import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const KEY_SECRET = Deno.env.get("RAZORPAY_KEY_SECRET");
const db = createClient(URL, SERVICE_KEY);
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: CORS });
const hex = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)].map((v) => v.toString(16).padStart(2, "0")).join("");
async function signature(secret: string, message: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message)));
}
function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST required" }, 405);
  if (!KEY_SECRET) return json({ error: "Razorpay secret is not configured." }, 503);

  try {
    const body = await req.json();
    const paymentId = String(body.razorpay_payment_id || "").trim();
    const gatewayOrderId = String(body.razorpay_order_id || "").trim();
    const suppliedSignature = String(body.razorpay_signature || "").trim();
    if (!paymentId || !gatewayOrderId || !suppliedSignature) return json({ success: false, error: "Missing payment verification fields." }, 400);

    const expected = await signature(KEY_SECRET, `${gatewayOrderId}|${paymentId}`);
    if (!safeEqual(expected, suppliedSignature)) return json({ success: false, error: "Invalid payment signature." }, 400);

    const { data: order, error: findError } = await db.from("orders")
      .select("id,order_number,payment_status,order_status,gateway_order_id,total,stock_deducted")
      .eq("gateway_order_id", gatewayOrderId).eq("gateway", "razorpay").maybeSingle();
    if (findError) throw findError;
    if (!order) return json({ success: false, error: "Order not found." }, 404);

    if (order.payment_status === "paid") {
      return json({
        success: true, order_id: order.id, order_number: order.order_number, payment_id: paymentId,
        redirect_url: `/payment-success.html?order=${encodeURIComponent(order.order_number)}`,
      });
    }

    // This RPC is transactional and idempotent. A failed item rolls back all stock changes.
    const { error: stockError } = await db.rpc("reserve_order_stock", { p_order_id: order.id });
    if (stockError) {
      // Payment may already have been captured. Leave the order pending for manual review;
      // do not falsely report success or partially deduct inventory.
      console.error("Stock reservation failed after payment verification", stockError);
      // Record the captured payment even though inventory needs manual review.
      const { error: paidReviewError } = await db.from("orders").update({
        gateway: "razorpay", gateway_payment_id: paymentId,
        payment_status: "paid", order_status: "new", is_confirmed: false,
        payment_method: "razorpay", updated_at: new Date().toISOString(),
      }).eq("id", order.id).eq("payment_status", "pending");
      if (paidReviewError) throw paidReviewError;
      return json({
        success: false,
        payment_received: true,
        order_number: order.order_number,
        error: "Your payment was received, but stock needs a manual check. Please contact Trends by AK with your order number.",
      }, 409);
    }

    const { data: updated, error: updateError } = await db.from("orders").update({
      gateway: "razorpay", gateway_payment_id: paymentId,
      payment_status: "paid", order_status: "confirmed", is_confirmed: true,
      payment_method: "razorpay", updated_at: new Date().toISOString(),
    }).eq("id", order.id).eq("payment_status", "pending")
      .select("id").maybeSingle();
    if (updateError) throw updateError;

    // If another verification request won the race, the stock RPC remains idempotent.
    if (!updated) {
      const { data: latest, error: latestError } = await db.from("orders")
        .select("payment_status").eq("id", order.id).maybeSingle();
      if (latestError) throw latestError;
      if (latest?.payment_status !== "paid") return json({ success: false, error: "Order payment status changed. Please contact support." }, 409);
    }

    try {
      await fetch(`${URL}/functions/v1/order-confirmation`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${SERVICE_KEY}` },
        body: JSON.stringify({ order_id: order.id }),
      });
    } catch (e) { console.error("Order confirmation notification failed", e); }

    return json({
      success: true, order_id: order.id, order_number: order.order_number, payment_id: paymentId,
      redirect_url: `/payment-success.html?order=${encodeURIComponent(order.order_number)}`,
    });
  } catch (error) {
    console.error(error);
    return json({ success: false, error: error instanceof Error ? error.message : "Payment verification failed." }, 500);
  }
});

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const KEY_ID = Deno.env.get("RAZORPAY_KEY_ID");
const KEY_SECRET = Deno.env.get("RAZORPAY_KEY_SECRET");
const db = createClient(URL, SERVICE_KEY);
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: CORS });
const money = (n: number) => Math.round(n * 100) / 100;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST required" }, 405);
  if (!KEY_ID || !KEY_SECRET) return json({ error: "Razorpay credentials are not configured." }, 503);

  let orderId: string | null = null;
  let reservedCouponId: string | number | null = null;
  let reservedCouponCount: number | null = null;
  let couponReservationActive = false;
  try {
    const body = await req.json();
    const items = Array.isArray(body.items) ? body.items : [];
    const customer = body.customer || {};
    const couponCode = String(body.coupon_code || "").trim().toUpperCase();
    if (!items.length) return json({ error: "Cart is empty." }, 400);
    if (!customer.name || !customer.phone || !customer.address_line1 || !customer.city || !customer.state || !/^\d{6}$/.test(String(customer.postal_code || ""))) {
      return json({ error: "Please provide your name, phone and complete delivery address." }, 400);
    }

    const ids = [...new Set(items.map((x: any) => Number(x.product_id)).filter(Number.isSafeInteger))];
    if (!ids.length) return json({ error: "No valid products were provided." }, 400);
    const { data: products, error: pErr } = await db.from("products")
      .select("id,name,price,sale_price,stock,category,status").in("id", ids);
    if (pErr) throw pErr;
    const byId = new Map((products || []).map((p: any) => [Number(p.id), p]));
    const variantIds = [...new Set(items.map((x: any) => Number(x.variant_id)).filter(Number.isSafeInteger))];
    let variants: any[] = [];
    if (variantIds.length) {
      const { data, error } = await db.from("product_variants")
        .select("id,product_id,size,color,price,sale_price,stock,sku,status").in("id", variantIds);
      if (error) throw error;
      variants = data || [];
    }
    const byVariant = new Map(variants.map((v: any) => [Number(v.id), v]));
    let subtotal = 0;
    const orderItems: any[] = [];
    for (const item of items) {
      const product = byId.get(Number(item.product_id));
      const qty = Number(item.quantity);
      if (!product || product.status !== "active" || !Number.isSafeInteger(qty) || qty < 1 || qty > 50) {
        return json({ error: "A product in your cart is unavailable or has an invalid quantity." }, 400);
      }
      let variant: any = null;
      let unitPrice: number;
      if (item.variant_id !== undefined && item.variant_id !== null && item.variant_id !== "") {
        variant = byVariant.get(Number(item.variant_id));
        if (!variant || Number(variant.product_id) !== Number(product.id) || variant.status !== "active") {
          return json({ error: "A selected product option is unavailable." }, 400);
        }
        if (Number(variant.stock || 0) < qty) return json({ error: "Stock changed for a selected option. Please update your cart." }, 409);
        unitPrice = Number(variant.sale_price ?? variant.price ?? 0);
      } else {
        const { count, error } = await db.from("product_variants").select("id", { count: "exact", head: true })
          .eq("product_id", product.id).eq("status", "active");
        if (error) throw error;
        if ((count || 0) > 0) return json({ error: "Please select a size or colour option." }, 400);
        if (Number(product.stock || 0) < qty) return json({ error: "Stock changed for a product. Please update your cart." }, 409);
        unitPrice = Number(product.sale_price ?? product.price ?? 0);
      }
      if (!Number.isFinite(unitPrice) || unitPrice <= 0) return json({ error: "A product has an invalid price." }, 400);
      const lineTotal = money(unitPrice * qty);
      subtotal = money(subtotal + lineTotal);
      orderItems.push({
        product_id: product.id, variant_id: variant?.id ?? null, product_name: product.name,
        variant_size: variant?.size ?? null, variant_color: variant?.color ?? null,
        variant_sku: variant?.sku ?? null, unit_price: unitPrice, quantity: qty,
        line_total: lineTotal, category: product.category || "",
      });
    }

    let discount = 0;
    let coupon: any = null;
    if (couponCode) {
      const { data, error } = await db.from("coupons").select("*").eq("code", couponCode)
        .is("customer_id", null).eq("active", true).limit(1).maybeSingle();
      if (error) throw error;
      coupon = data;
      if (!coupon) return json({ error: "This coupon is not valid or has expired." }, 400);
      const now = Date.now();
      if (coupon.starts_at && new Date(coupon.starts_at).getTime() > now) return json({ error: "This coupon is not active yet." }, 400);
      if (coupon.expires_at && new Date(coupon.expires_at).getTime() < now) return json({ error: "This coupon has expired." }, 400);
      if (coupon.usage_limit != null && Number(coupon.used_count || 0) >= Number(coupon.usage_limit)) return json({ error: "This coupon has reached its usage limit." }, 400);
      if (subtotal < Number(coupon.min_order_value || 0)) return json({ error: "Your order does not meet this coupon's minimum value." }, 400);
      const email = String(customer.email || "").trim().toLowerCase();
      if (Number(coupon.per_customer_limit || 0) > 0) {
        if (!email) return json({ error: "Please enter your email address to use this coupon." }, 400);
        const { count, error: redErr } = await db.from("coupon_redemptions").select("id", { count: "exact", head: true })
          .eq("coupon_id", coupon.id).eq("customer_email", email);
        if (redErr) throw redErr;
        if ((count || 0) >= Number(coupon.per_customer_limit)) return json({ error: "This coupon has already been used for this email address." }, 400);
      }
      const productIds = Array.isArray(coupon.product_ids) ? coupon.product_ids.map(Number) : [];
      const categories = Array.isArray(coupon.categories) ? coupon.categories.map((v: any) => String(v).toLowerCase()) : [];
      const restricted = productIds.length > 0 || categories.length > 0;
      const eligible = orderItems.filter((x) => !restricted || productIds.includes(Number(x.product_id)) || categories.includes(String(x.category).toLowerCase()));
      const eligibleSubtotal = money(eligible.reduce((sum, x) => sum + x.unit_price * x.quantity, 0));
      if (eligibleSubtotal <= 0) return json({ error: "This coupon does not apply to the items in your cart." }, 400);
      discount = coupon.discount_type === "percent"
        ? eligibleSubtotal * Number(coupon.discount_value) / 100
        : Math.min(Number(coupon.discount_value), eligibleSubtotal);
      if (coupon.max_discount != null) discount = Math.min(discount, Number(coupon.max_discount));
      discount = money(Math.max(0, discount));
    }

    const discountedSubtotal = money(Math.max(0, subtotal - discount));
    const shipping = discountedSubtotal >= 999 ? 0 : 50;
    const total = money(discountedSubtotal + shipping);
    const amountPaise = Math.round(total * 100);
    if (amountPaise < 100) return json({ error: "Order total must be at least ₹1." }, 400);
    const orderNumber = `TAK-${Date.now().toString(36).toUpperCase()}`;

    const { data: order, error: orderErr } = await db.from("orders").insert({
      order_number: orderNumber, gateway: "razorpay", payment_status: "pending", order_status: "new",
      is_confirmed: false, stock_deducted: false, currency: "INR", subtotal, discount,
      shipping_fee: shipping, cod_fee: 0, tax: 0, total, coupon_code: couponCode || null,
      customer_name: customer.name, customer_email: customer.email || null, customer_phone: customer.phone,
      address_line1: customer.address_line1, address_line2: customer.address_line2 || null,
      city: customer.city, state: customer.state, postal_code: customer.postal_code, country: customer.country || "India",
      notes: customer.notes || null, source: body.attribution?.source || "website",
      medium: body.attribution?.medium || "website", campaign: body.attribution?.campaign || null,
      landing_page: body.attribution?.landing_page || null, referrer: body.attribution?.referrer || null,
      session_id: body.attribution?.session_id || null, payment_method: "razorpay",
    }).select("id,order_number,total").single();
    if (orderErr) throw orderErr;
    orderId = order.id;

    const { error: itemErr } = await db.from("order_items").insert(orderItems.map(({ category, ...x }) => ({ ...x, order_id: order.id })));
    if (itemErr) throw itemErr;

    if (coupon) {
      const oldCount = Number(coupon.used_count || 0);
      const { data: updated, error: updateCouponErr } = await db.from("coupons")
        .update({ used_count: oldCount + 1, updated_at: new Date().toISOString() })
        .eq("id", coupon.id).eq("used_count", oldCount).select("id").maybeSingle();
      if (updateCouponErr) throw updateCouponErr;
      if (!updated) throw new Error("This coupon was just used up. Please try again.");
      reservedCouponId = coupon.id;
      reservedCouponCount = oldCount + 1;
      couponReservationActive = true;
      const { error: redemptionErr } = await db.from("coupon_redemptions").insert({
        coupon_id: coupon.id, order_id: order.id,
        customer_email: String(customer.email || "").trim().toLowerCase() || null,
        discount_amount: discount,
      });
      if (redemptionErr) {
        await db.from("coupons").update({ used_count: oldCount, updated_at: new Date().toISOString() })
          .eq("id", coupon.id).eq("used_count", oldCount + 1);
        couponReservationActive = false;
        throw redemptionErr;
      }
    }

    const auth = btoa(`${KEY_ID}:${KEY_SECRET}`);
    const response = await fetch("https://api.razorpay.com/v1/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Basic ${auth}` },
      body: JSON.stringify({ amount: amountPaise, currency: "INR", receipt: orderNumber.slice(0, 40), notes: { order_number: orderNumber } }),
    });
    const razor = await response.json();
    if (!response.ok) {
      await db.from("orders").update({ payment_status: "failed", order_status: "cancelled" }).eq("id", order.id);
      if (coupon) {
        await db.from("coupon_redemptions").delete().eq("order_id", order.id).eq("coupon_id", coupon.id);
        await db.from("coupons").update({ used_count: Number(coupon.used_count || 0), updated_at: new Date().toISOString() })
          .eq("id", coupon.id).eq("used_count", Number(coupon.used_count || 0) + 1);
        couponReservationActive = false;
      }
      orderId = null;
      return json({ error: razor?.error?.description || "Could not start Razorpay payment." }, 502);
    }
    const { error: gatewayUpdateError } = await db.from("orders").update({ gateway_order_id: razor.id }).eq("id", order.id);
    if (gatewayUpdateError) throw gatewayUpdateError;

    return json({
      order_id: razor.id, order_number: orderNumber, amount: amountPaise,
      currency: "INR", key_id: KEY_ID, discount, shipping_fee: shipping, total,
    });
  } catch (error) {
    console.error(error);
    if (orderId) {
      if (couponReservationActive && reservedCouponId !== null && reservedCouponCount !== null) {
        await db.from("coupon_redemptions").delete().eq("order_id", orderId).eq("coupon_id", reservedCouponId);
        await db.from("coupons").update({ used_count: reservedCouponCount - 1, updated_at: new Date().toISOString() })
          .eq("id", reservedCouponId).eq("used_count", reservedCouponCount);
      }
      await db.from("orders").update({ payment_status: "failed", order_status: "cancelled" }).eq("id", orderId);
    }
    return json({ error: error instanceof Error ? error.message : "Checkout could not be started." }, 500);
  }
});

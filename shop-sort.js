(function(){"use strict";function addStyles(){if(document.getElementById("tbkCatalogFilterStyles"))return;var s=document.createElement("style");s.id="tbkCatalogFilterStyles";s.textContent=".tbk-catalog-filters{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:0 0 22px}.tbk-catalog-filters select{height:42px;border:1px solid #ddd6cc;border-radius:10px;padding:0 34px 0 12px;background:#fff;color:#1d1b19;font:500 12px Arial,sans-serif;cursor:pointer}.tbk-catalog-filters label{font-size:11px;color:#777;font-weight:700;margin-right:4px}@media(max-width:700px){.tbk-catalog-filters{display:grid;grid-template-columns:1fr 1fr}.tbk-catalog-filters select{width:100%}}@media(max-width:430px){.tbk-catalog-filters{grid-template-columns:1fr}}";document.head.appendChild(s)}function get(){var grid=document.getElementById("shopProductGrid")||document.querySelector(".shop-product-grid,.product-grid");return grid?{grid:grid,cards:Array.from(grid.querySelectorAll(".shop-product-card,.product-card"))}:null}function cat(c){var e=c.querySelector(".shop-product-category,.product-category,[data-category]");return String(e?(e.dataset.category||e.textContent):"").trim().toLowerCase()}function name(c){return String((c.querySelector(".shop-product-info h3 a,.shop-product-info h3,h3 a,h3")||{}).textContent||"").trim()}function price(c){return Number(String((c.querySelector(".shop-price-row strong,.product-price,.price")||{}).textContent||"").replace(/[^0-9.]/g,""))||0}function setup(){var x=get();if(!x)return;addStyles();var bar=document.getElementById("tbkCatalogFilters");if(!bar){bar=document.createElement("div");bar.id="tbkCatalogFilters";bar.className="tbk-catalog-filters";bar.innerHTML='<label>Category <select id="tbkCategoryFilter"><option value="all">All Categories</option></select></label><label>Sort by <select id="tbkShopSort"><option value="relevance">Relevance</option><option value="price-asc">Price: Low to High</option><option value="price-desc">Price: High to Low</option><option value="newest">Newest</option><option value="name-asc">Name: A to Z</option><option value="name-desc">Name: Z to A</option></select></label>';var t=document.querySelector(".shop-toolbar");if(t)t.insertAdjacentElement("afterend",bar);else x.grid.parentElement.insertBefore(bar,x.grid);document.getElementById("tbkCategoryFilter").onchange=apply;document.getElementById("tbkShopSort").onchange=apply}var cs=document.getElementById("tbkCategoryFilter");var current=cs.value;var set=new Set();x.cards.forEach(function(c){var v=cat(c);if(v)set.add(v)});cs.innerHTML='<option value="all">All Categories</option>'+Array.from(set).sort().map(function(v){return '<option value="'+v+'">'+v.replace(/\b\w/g,function(c){return c.toUpperCase()})+'</option>'}).join("");if(Array.from(cs.options).some(function(o){return o.value===current}))cs.value=current;apply()}function apply(){var x=get(),cs=document.getElementById("tbkCategoryFilter"),ss=document.getElementById("tbkShopSort");if(!x||!cs||!ss)return;x.cards.forEach(function(c){c.style.display=cs.value==="all"||cat(c)===cs.value?"":"none"});var visible=x.cards.filter(function(c){return c.style.display!=="none"});visible.sort(function(a,b){if(ss.value==="price-asc")return price(a)-price(b);if(ss.value==="price-desc")return price(b)-price(a);if(ss.value==="name-asc")return name(a).localeCompare(name(b));if(ss.value==="name-desc")return name(b).localeCompare(name(a));if(ss.value==="newest")return x.cards.indexOf(b)-x.cards.indexOf(a);return 0});visible.forEach(function(c){x.grid.appendChild(c)});var count=document.getElementById("shopCount");if(count)count.textContent=visible.length+" product"+(visible.length===1?"":"s")}function start(){setup();var x=get();if(x&&!window.tbkCatalogObserver){window.tbkCatalogObserver=new MutationObserver(function(){clearTimeout(window.tbkCatalogTimer);window.tbkCatalogTimer=setTimeout(setup,50)});window.tbkCatalogObserver.observe(x.grid,{childList:true})}}if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",start);else start();setTimeout(start,250);setTimeout(start,750);setTimeout(start,1500)})();

(function () {
  "use strict";

  let observer = null;
  let timer = null;
  let busy = false;

  function getGrid() {
    const grid =
      document.getElementById("shopProductGrid") ||
      document.querySelector(".shop-product-grid, .product-grid");

    return grid ? {
      grid,
      cards: Array.from(
        grid.querySelectorAll(".shop-product-card, .product-card")
      )
    } : null;
  }

  function category(card) {
    const el = card.querySelector(
      ".shop-product-category, .product-category, [data-category]"
    );

    return String(
      el ? (el.dataset.category || el.textContent) : ""
    ).trim().toLowerCase();
  }

  function name(card) {
    return String(
      card.querySelector(
        ".shop-product-info h3 a, .shop-product-info h3, h3 a, h3"
      )?.textContent || ""
    ).trim();
  }

  function price(card) {
    const el = card.querySelector(
      ".shop-price-row strong, .product-price, .price"
    );

    return Number(
      String(el?.textContent || "").replace(/[^0-9.]/g, "")
    ) || 0;
  }

  function addStyles() {
    if (document.getElementById("tbkCatalogFilterStyles")) return;

    const style = document.createElement("style");
    style.id = "tbkCatalogFilterStyles";

    style.textContent = `
      .tbk-catalog-filters {
        display: flex;
        gap: 10px;
        align-items: center;
        flex-wrap: wrap;
        margin: 0 0 22px;
      }

      .tbk-catalog-filters select {
        height: 44px;
        min-width: 150px;
        max-width: 100%;
        border: 1px solid #ddd6cc;
        border-radius: 10px;
        padding: 0 12px;
        background: #fff;
        color: #1d1b19;
        font: 500 13px Arial, sans-serif;
      }

      @media (max-width: 700px) {
        .tbk-catalog-filters {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
        }

        .tbk-catalog-filters select {
          width: 100%;
          min-width: 0;
        }
      }

      @media (max-width: 430px) {
        .tbk-catalog-filters {
          grid-template-columns: 1fr;
        }
      }
    `;

    document.head.appendChild(style);
  }

  function setup() {
    if (busy) return;

    const data = get();
    if (!data || !data.cards.length) return;

    addStyles();

    let bar = document.getElementById("tbkCatalogFilters");

    if (!bar) {
      bar = document.createElement("div");
      bar.id = "tbkCatalogFilters";
      bar.className = "tbk-catalog-filters";

      bar.innerHTML = `
        <label>
          Category
          <select id="tbkCategoryFilter">
            <option value="all">All Categories</option>
          </select>
        </label>

        <label>
          Sort by
          <select id="tbkShopSort">
            <option value="relevance">Relevance</option>
            <option value="price-asc">Price: Low to High</option>
            <option value="price-desc">Price: High to Low</option>
            <option value="newest">Newest</option>
            <option value="name-asc">Name: A to Z</option>
            <option value="name-desc">Name: Z to A</option>
          </select>
        </label>
      `;

      const toolbar = document.querySelector(".shop-toolbar");

      if (toolbar) {
        toolbar.insertAdjacentElement("afterend", bar);
      } else {
        data.grid.parentElement.insertBefore(bar, data.grid);
      }

      document.getElementById("tbkCategoryFilter")
        .addEventListener("change", apply);

      document.getElementById("tbkShopSort")
        .addEventListener("change", apply);
    }

    const select = document.getElementById("tbkCategoryFilter");
    if (!select) return;

    const previous = select.value;
    const categories = [...new Set(
      data.cards.map(category).filter(Boolean)
    )].sort();

    select.innerHTML =
      '<option value="all">All Categories</option>' +
      categories.map(value =>
        `<option value="${value.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}">
          ${value.replace(/\b\w/g, c => c.toUpperCase())}
        </option>`
      ).join("");

    if (categories.includes(previous)) {
      select.value = previous;
    }

    apply();
  }

  function apply() {
    if (busy) return;

    const data = get();
    const categorySelect = document.getElementById("tbkCategoryFilter");
    const sortSelect = document.getElementById("tbkShopSort");

    if (!data || !categorySelect || !sortSelect) return;

    busy = true;

    try {
      const original = data.cards;

      const visible = original.filter(card => {
        const matches =
          categorySelect.value === "all" ||
          category(card) === categorySelect.value;

        card.hidden = !matches;
        return matches;
      });

      const sort = sortSelect.value;

      visible.sort((a, b) => {
        if (sort === "price-asc") return price(a) - price(b);
        if (sort === "price-desc") return price(b) - price(a);
        if (sort === "name-asc") return name(a).localeCompare(name(b));
        if (sort === "name-desc") return name(b).localeCompare(name(a));

        if (sort === "newest") {
          return original.indexOf(b) - original.indexOf(a);
        }

        return original.indexOf(a) - original.indexOf(b);
      });

      const ordered = [
        ...visible,
        ...original.filter(card => card.hidden)
      ];

      const needsReorder = ordered.some(
        (card, index) => data.grid.children[index] !== card
      );

      if (needsReorder) {
        if (observer) observer.disconnect();

        const fragment = document.createDocumentFragment();
        ordered.forEach(card => fragment.appendChild(card));
        data.grid.appendChild(fragment);

        watchGrid(data.grid);
      }

      const count = document.getElementById("shopCount");

      if (count) {
        count.textContent =
          visible.length + " product" +
          (visible.length === 1 ? "" : "s");
      }
    } finally {
      busy = false;
    }
  }

  function watchGrid(grid) {
    if (!("MutationObserver" in window)) return;

    if (observer) observer.disconnect();

    observer = new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(setup, 200);
    });

    observer.observe(grid, { childList: true });
  }

  function start() {
    setup();

    const data = get();

    if (data) {
      watchGrid(data.grid);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }

  setTimeout(start, 500);
  setTimeout(start, 1500);

})();

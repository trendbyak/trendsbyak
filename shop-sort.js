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

    const data = getGrid();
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

    const data = getGrid();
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

    const data = getGrid();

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

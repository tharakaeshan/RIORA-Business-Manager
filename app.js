
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
    getAuth, onAuthStateChanged, signInWithEmailAndPassword,
    createUserWithEmailAndPassword, signOut
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
    getFirestore, doc, getDoc, setDoc, onSnapshot, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

// RIORA Firebase project configuration
const firebaseConfig = {
    apiKey: "AIzaSyBQlDepPA0j_qPOv-I6QyD1uur4jdPyD8s",
    authDomain: "riora-business-manager.firebaseapp.com",
    projectId: "riora-business-manager",
    storageBucket: "riora-business-manager.firebasestorage.app",
    messagingSenderId: "832938321572",
    appId: "1:832938321572:web:fadaec7193006ca4166831",
    measurementId: "G-CYMPXNEFSY"
};

const firebaseApp = initializeApp(firebaseConfig);
const auth = getAuth(firebaseApp);
const db = getFirestore(firebaseApp);
const LEGACY_STORAGE_KEY = "myBusinessManager_v1";

const today = () => new Date().toISOString().slice(0, 10);

function emptyState() {
    return { items: [], purchases: [], sales: [] };
}

let state = emptyState();
let currentUser = null;
let cloudUnsubscribe = null;
let cloudReady = false;
let saveQueue = Promise.resolve();
let applyingRemoteSnapshot = false;

function normalizeState(data) {
    return {
        items: Array.isArray(data?.items) ? data.items : [],
        purchases: Array.isArray(data?.purchases) ? data.purchases : [],
        sales: Array.isArray(data?.sales) ? data.sales : []
    };
}

async function saveState() {
    if (!currentUser || !cloudReady || applyingRemoteSnapshot) return;
    const userId = currentUser.uid;
    const payload = JSON.parse(JSON.stringify(normalizeState(state)));
    const ref = doc(db, "users", userId, "privateData", "main");
    saveQueue = saveQueue.then(() => setDoc(ref, {
        ...payload,
        updatedAt: serverTimestamp()
    })).catch(error => {
        console.error("Cloud save failed:", error);
        toast("Cloud save failed. Check your internet and Firebase settings.");
        throw error;
    });
    return saveQueue;
}

function setConnectionStatus(message, isOnline = true) {
    const el = document.getElementById("connection-status");
    if (!el) return;
    el.textContent = (isOnline ? "● " : "● ") + message;
    el.style.color = isOnline ? "#15966a" : "#d64b55";
}

function money(value) {
    return "Rs. " + Number(value || 0).toLocaleString("en-LK", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    });
}

function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, c => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    }[c]));
}

function toast(message) {
    const el = document.getElementById("toast");
    el.textContent = message;
    el.classList.add("show");

    setTimeout(() => el.classList.remove("show"), 3000);
}

function getItem(id) {
    return state.items.find(item => item.id === id);
}

function itemStock(item) {
    return (item.batches || []).reduce(
        (sum, batch) => sum + Number(batch.qty), 0
    );
}

function totalStock() {
    return state.items.reduce(
        (sum, item) => sum + itemStock(item), 0
    );
}

function totalSales() {
    return state.sales.reduce((sum, sale) => sum + sale.total, 0);
}

function totalProfit() {
    return state.sales.reduce((sum, sale) => sum + sale.profit, 0);
}

function totalPurchaseCost() {
    return state.purchases.reduce((sum, p) => sum + p.total, 0);
}

function totalCOGS() {
    return state.sales.reduce((sum, sale) => sum + sale.cost, 0);
}

function stockValue() {
    return state.items.reduce((sum, item) => {
        return sum + (item.batches || []).reduce(
            (v, batch) => v + batch.qty * batch.unitCost, 0
        );
    }, 0);
}

function formatDate(date) {
    if (!date) return "—";
    return new Date(date + "T00:00:00").toLocaleDateString("en-GB");
}


// ========================================
// NAVIGATION
// ========================================

function showPage(name) {
    document.querySelectorAll(".page").forEach(page => {
        page.classList.toggle("active", page.id === "page-" + name);
    });

    document.querySelectorAll(".nav-link").forEach(button => {
        button.classList.toggle("active", button.dataset.page === name);
    });

    const titles = {
        dashboard: "Dashboard",
        items: "Items & Stock",
        purchases: "Purchases",
        sales: "Sales",
        reports: "Reports"
    };

    document.getElementById("page-title").textContent =
        titles[name] || "Dashboard";
}

document.querySelectorAll(".nav-link").forEach(button => {
    button.addEventListener("click", () => showPage(button.dataset.page));
});

document.querySelectorAll("[data-goto]").forEach(button => {
    button.addEventListener("click", () => showPage(button.dataset.goto));
});


// ========================================
// ADD ITEM MODAL
// ========================================

const modal = document.getElementById("item-modal");

function openModal() {
    modal.classList.add("show");
    document.getElementById("item-name").focus();
}

function closeModal() {
    modal.classList.remove("show");
}

document.getElementById("open-item-modal")
    .addEventListener("click", openModal);

document.getElementById("close-item-modal")
    .addEventListener("click", closeModal);

document.getElementById("cancel-item")
    .addEventListener("click", closeModal);

modal.addEventListener("click", e => {
    if (e.target === modal) closeModal();
});


// ========================================
// ADD NEW ITEM
// ========================================

document.getElementById("item-form").addEventListener("submit", e => {
    e.preventDefault();

    const name = document.getElementById("item-name").value.trim();

    let code = document.getElementById("item-code").value.trim();

    const qty = Number(document.getElementById("item-qty").value);
    const cost = Number(document.getElementById("item-cost").value);
    const sell = Number(document.getElementById("item-sell").value);

    if (
        !name ||
        !Number.isInteger(qty) ||
        qty < 0 ||
        cost < 0 ||
        sell < 0
    ) {
        toast("Please enter valid item details.");
        return;
    }

    if (!code) {
        code = "ITEM-" + String(Date.now()).slice(-6);
    }

    if (state.items.some(i => i.code.toLowerCase() === code.toLowerCase())) {
        toast("That item code is already being used.");
        return;
    }

    const item = {
        id: crypto.randomUUID(),
        name,
        code,
        sellPrice: sell,
        batches: []
    };

    if (qty > 0) {
        item.batches.push({
            id: crypto.randomUUID(),
            qty,
            unitCost: cost,
            date: today()
        });

        state.purchases.push({
            id: crypto.randomUUID(),
            itemId: item.id,
            itemName: name,
            qty,
            unitCost: cost,
            total: qty * cost,
            date: today(),
            note: "Opening stock",
            isOpeningStock: true
        });
    }

    state.items.push(item);

    saveState();

    e.target.reset();

    document.getElementById("item-qty").value = 0;
    document.getElementById("item-cost").value = 0;
    document.getElementById("item-sell").value = 0;

    closeModal();
    renderAll();

    toast("Item added successfully.");
});


// ========================================
// ITEM DROPDOWNS
// ========================================

function fillItemSelects() {

    const options = state.items.map(item => `
        <option value="${item.id}">
            ${escapeHTML(item.name)}
            (${escapeHTML(item.code)})
            — ${itemStock(item)} in stock
        </option>
    `).join("");

    ["purchase-item", "sale-item"].forEach(id => {

        const select = document.getElementById(id);
        const oldValue = select.value;

        select.innerHTML =
            '<option value="">Choose an item</option>' + options;

        if (state.items.some(i => i.id === oldValue)) {
            select.value = oldValue;
        }
    });

    updateSaleHint();
}

document.getElementById("sale-item")
    .addEventListener("change", updateSaleHint);

function updateSaleHint() {

    const item = getItem(
        document.getElementById("sale-item").value
    );

    document.getElementById("sale-stock-hint").textContent = item
        ? `Available stock: ${itemStock(item)} units. Usual selling price: ${money(item.sellPrice)} per unit.`
        : "Select an item to see available stock.";
}


// ========================================
// ADD PURCHASE
// ========================================

document.getElementById("purchase-form").addEventListener("submit", e => {

    e.preventDefault();

    const item = getItem(
        document.getElementById("purchase-item").value
    );

    const qty = Number(document.getElementById("purchase-qty").value);
    const price = Number(document.getElementById("purchase-price").value);

    const date = document.getElementById("purchase-date").value;
    const note = document.getElementById("purchase-note").value.trim();

    if (!item) {
        toast("Please add and select an item first.");
        return;
    }

    if (
        !Number.isInteger(qty) ||
        qty < 1 ||
        price < 0 ||
        !date
    ) {
        toast("Please enter valid purchase details.");
        return;
    }

    item.batches.push({
        id: crypto.randomUUID(),
        qty,
        unitCost: price,
        date
    });

    state.purchases.unshift({
        id: crypto.randomUUID(),
        itemId: item.id,
        itemName: item.name,
        qty,
        unitCost: price,
        total: qty * price,
        date,
        note,
        isOpeningStock: false
    });

    saveState();

    e.target.reset();
    document.getElementById("purchase-date").value = today();

    renderAll();

    toast("Purchase saved. Stock increased.");
});


// ========================================
// ADD SALE
// ========================================

document.getElementById("sale-form").addEventListener("submit", e => {

    e.preventDefault();

    const item = getItem(
        document.getElementById("sale-item").value
    );

    const qty = Number(document.getElementById("sale-qty").value);
    const price = Number(document.getElementById("sale-price").value);

    const date = document.getElementById("sale-date").value;
    const note = document.getElementById("sale-note").value.trim();

    if (!item) {
        toast("Please add and select an item first.");
        return;
    }

    if (
        !Number.isInteger(qty) ||
        qty < 1 ||
        price < 0 ||
        !date
    ) {
        toast("Please enter valid sale details.");
        return;
    }

    const available = itemStock(item);

    if (qty > available) {
        toast(`Not enough stock. Only ${available} unit(s) available.`);
        return;
    }

    let remaining = qty;
    let cost = 0;

    const batches = [...item.batches].sort(
        (a, b) => (a.date || "").localeCompare(b.date || "")
    );

    for (const batch of batches) {

        if (remaining === 0) break;

        const take = Math.min(batch.qty, remaining);

        batch.qty -= take;
        remaining -= take;

        cost += take * batch.unitCost;
    }

    item.batches = item.batches.filter(batch => batch.qty > 0);

    const total = qty * price;

    state.sales.unshift({
        id: crypto.randomUUID(),
        itemId: item.id,
        itemName: item.name,
        qty,
        unitPrice: price,
        total,
        cost,
        profit: total - cost,
        date,
        note
    });

    saveState();

    e.target.reset();
    document.getElementById("sale-date").value = today();

    renderAll();

    toast("Sale saved. Stock decreased.");
});


// ========================================
// TABLE FUNCTION
// ========================================

function table(headers, rows) {

    return `
        <table>
            <thead>
                <tr>
                    ${headers.map(h => `<th>${h}</th>`).join("")}
                </tr>
            </thead>

            <tbody>
                ${rows.map(row => `
                    <tr>
                        ${row.map(cell => `<td>${cell}</td>`).join("")}
                    </tr>
                `).join("")}
            </tbody>
        </table>
    `;
}


// ========================================
// DASHBOARD
// ========================================

function renderDashboard() {

    document.getElementById("stat-items").textContent =
        state.items.length;

    document.getElementById("stat-stock").textContent =
        totalStock().toLocaleString();

    document.getElementById("stat-sales").textContent =
        money(totalSales());

    document.getElementById("stat-profit").textContent =
        money(totalProfit());

    const recent = state.sales.slice(0, 5);

    document.getElementById("recent-sales").innerHTML =
        recent.length
            ? table(
                ["Date", "Item", "Qty", "Total", "Profit"],
                recent.map(s => [
                    formatDate(s.date),
                    `<span class="item-title">${escapeHTML(s.itemName)}</span>`,
                    s.qty,
                    money(s.total),
                    `<span class="${s.profit >= 0 ? "positive" : ""}">${money(s.profit)}</span>`
                ])
            )
            : '<div class="empty">No sales recorded yet.</div>';

    const low = state.items
        .filter(i => itemStock(i) <= 5)
        .sort((a, b) => itemStock(a) - itemStock(b));

    document.getElementById("low-stock-list").innerHTML =
        low.length
            ? low.map(i => `
                <div class="low-stock-row">
                    <div>
                        <strong>${escapeHTML(i.name)}</strong>
                        <small>${escapeHTML(i.code)}</small>
                    </div>
                    <b>${itemStock(i)} left</b>
                </div>
            `).join("")
            : '<div class="empty">No low-stock items. Great!</div>';
}


// ========================================
// ITEMS TABLE
// ========================================

function renderItems() {

    const q = document.getElementById("item-search")
        .value.trim().toLowerCase();

    const items = state.items.filter(item =>
        item.name.toLowerCase().includes(q) ||
        item.code.toLowerCase().includes(q)
    );

    document.getElementById("item-count").textContent =
        `${items.length} item(s)`;

    document.getElementById("items-table").innerHTML =

        items.length
            ? table(
                ["Item", "Code", "In stock", "Usual sell price", "Stock status", "Action"],

                items.map(item => {

                    const n = itemStock(item);

                    const status = n === 0
                        ? '<span class="pill out">Out of stock</span>'
                        : n <= 5
                            ? '<span class="pill low">Low stock</span>'
                            : '<span class="pill">In stock</span>';

                    return [
                        `<span class="item-title">${escapeHTML(item.name)}</span>`,
                        escapeHTML(item.code),
                        n,
                        money(item.sellPrice),
                        status,
                        `<button class="action-button" data-edit-type="item" data-id="${item.id}">Edit</button>`
                    ];
                })
            )
            : '<div class="empty">No items found. Add your first item to get started.</div>';
}

document.getElementById("item-search")
    .addEventListener("input", renderItems);


// ========================================
// PURCHASE HISTORY
// ========================================

function renderPurchases() {

    document.getElementById("purchases-table").innerHTML =

        state.purchases.length
            ? table(
                ["Date", "Item", "Qty", "Buying price", "Total", "Note", "Action"],

                state.purchases.map(p => [
                    formatDate(p.date),
                    escapeHTML(p.itemName),
                    p.qty,
                    money(p.unitCost),
                    money(p.total),
                    escapeHTML(p.note || "—"),
                    `<button class="action-button" data-edit-type="purchase" data-id="${p.id}">Edit</button>`
                ])
            )
            : '<div class="empty">No purchases recorded yet.</div>';
}


// ========================================
// SALES HISTORY
// ========================================

function renderSales() {

    document.getElementById("sales-table").innerHTML =

        state.sales.length
            ? table(
                ["Date", "Item", "Qty", "Selling price", "Sales total", "Cost", "Profit", "Action"],

                state.sales.map(s => [
                    formatDate(s.date),
                    escapeHTML(s.itemName),
                    s.qty,
                    money(s.unitPrice),
                    money(s.total),
                    money(s.cost),
                    `<span class="${s.profit >= 0 ? "positive" : ""}">${money(s.profit)}</span>`,
                    `<button class="action-button" data-edit-type="sale" data-id="${s.id}">Edit</button>`
                ])
            )
            : '<div class="empty">No sales recorded yet.</div>';
}


// ========================================
// REPORTS
// ========================================

function renderReports() {

    document.getElementById("report-purchases").textContent =
        money(totalPurchaseCost());

    document.getElementById("report-sales").textContent =
        money(totalSales());

    document.getElementById("report-cogs").textContent =
        money(totalCOGS());

    document.getElementById("report-profit").textContent =
        money(totalProfit());

    document.getElementById("stock-value").textContent =
        money(stockValue());

    document.getElementById("profit-table").innerHTML =

        state.sales.length
            ? table(
                ["Date", "Item", "Sales value", "Stock cost", "Gross profit"],

                state.sales.map(s => [
                    formatDate(s.date),
                    escapeHTML(s.itemName),
                    money(s.total),
                    money(s.cost),
                    `<span class="${s.profit >= 0 ? "positive" : ""}">${money(s.profit)}</span>`
                ])
            )
            : '<div class="empty">Profit details will appear after you record sales.</div>';
}


// ========================================
// EDIT SYSTEM
// ========================================

const editModal = document.getElementById("edit-modal");

let currentEdit = null;

function openEdit(type, id) {

    const record = type === "item"
        ? getItem(id)
        : type === "purchase"
            ? state.purchases.find(x => x.id === id)
            : state.sales.find(x => x.id === id);

    if (!record) return;

    currentEdit = { type, id };

    const fields = document.getElementById("edit-fields");

    const title = document.getElementById("edit-modal-title");

    const desc = document.getElementById("edit-modal-description");


    // EDIT ITEM

    if (type === "item") {

        title.textContent = "Edit item";

        desc.textContent =
            "Change the product name, code or usual selling price.";

        fields.innerHTML = `

            <label>Item name
                <input name="name" required maxlength="80"
                    value="${escapeHTML(record.name)}">
            </label>

            <label>Item code
                <input name="code" required maxlength="30"
                    value="${escapeHTML(record.code)}">
            </label>

            <label>Usual selling price (Rs.)
                <input name="sellPrice" type="number"
                    min="0" step="0.01" required
                    value="${record.sellPrice}">
            </label>

            <p class="form-note">
                Stock quantities and past transaction prices are not changed.
            </p>
        `;

    }

    // EDIT PURCHASE

    else if (type === "purchase") {

        title.textContent = "Edit purchase";

        desc.textContent =
            "Correct the purchase date, quantity, buying price or note.";

        fields.innerHTML = `

            <label>Item
                <select name="itemId" required>
                    ${state.items.map(i => `
                        <option value="${i.id}"
                            ${i.id === record.itemId ? "selected" : ""}>
                            ${escapeHTML(i.name)} (${escapeHTML(i.code)})
                        </option>
                    `).join("")}
                </select>
            </label>

            <label>Quantity
                <input name="qty" type="number" min="1"
                    step="1" required value="${record.qty}">
            </label>

            <label>Buying price per unit (Rs.)
                <input name="unitCost" type="number"
                    min="0" step="0.01" required
                    value="${record.unitCost}">
            </label>

            <label>Purchase date
                <input name="date" type="date"
                    required value="${record.date}">
            </label>

            <label>Note
                <input name="note" maxlength="120"
                    value="${escapeHTML(record.note || "")}">
            </label>

            <p class="form-note">
                Stock and sale profits will be recalculated automatically.
            </p>
        `;
    }

    // EDIT SALE

    else {

        title.textContent = "Edit sale";

        desc.textContent =
            "Correct the item, quantity, selling price or sale date.";

        fields.innerHTML = `

            <label>Item
                <select name="itemId" required>
                    ${state.items.map(i => `
                        <option value="${i.id}"
                            ${i.id === record.itemId ? "selected" : ""}>
                            ${escapeHTML(i.name)} (${escapeHTML(i.code)})
                        </option>
                    `).join("")}
                </select>
            </label>

            <label>Quantity
                <input name="qty" type="number" min="1"
                    step="1" required value="${record.qty}">
            </label>

            <label>Selling price per unit (Rs.)
                <input name="unitPrice" type="number"
                    min="0" step="0.01" required
                    value="${record.unitPrice}">
            </label>

            <label>Sale date
                <input name="date" type="date"
                    required value="${record.date}">
            </label>

            <label>Note
                <input name="note" maxlength="120"
                    value="${escapeHTML(record.note || "")}">
            </label>

            <p class="form-note">
                Stock cost and profit will be recalculated automatically.
            </p>
        `;
    }

    editModal.classList.add("show");
}


function closeEdit() {
    editModal.classList.remove("show");
    currentEdit = null;
}

document.getElementById("close-edit-modal")
    .addEventListener("click", closeEdit);

document.getElementById("cancel-edit")
    .addEventListener("click", closeEdit);

editModal.addEventListener("click", e => {
    if (e.target === editModal) closeEdit();
});

document.addEventListener("click", e => {

    const button = e.target.closest("[data-edit-type]");

    if (button) {
        openEdit(button.dataset.editType, button.dataset.id);
    }
});


// ========================================
// FIXED STOCK RECALCULATION
// ========================================

function isOpeningStock(purchase) {

    return purchase.isOpeningStock === true ||
        String(purchase.note || "").trim().toLowerCase() === "opening stock";
}


function recalculateInventory() {

    // 1. Reset all current stock batches.

    state.items.forEach(item => {
        item.batches = [];
    });


    // 2. Get opening stock purchases separately.

    const openingPurchases = state.purchases.filter(isOpeningStock);

    // 3. Get normal purchases separately.

    const normalPurchases = state.purchases.filter(
        purchase => !isOpeningStock(purchase)
    );


    // 4. Opening stock MUST be available before normal transactions.
    // Its entered date must not cause old sales to fail.

    for (const purchase of openingPurchases) {

        const item = getItem(purchase.itemId);

        if (!item) {
            throw new Error(
                "An opening stock record refers to a missing item."
            );
        }

        const qty = Number(purchase.qty);
        const cost = Number(purchase.unitCost);

        if (
            !Number.isInteger(qty) ||
            qty < 0 ||
            !Number.isFinite(cost) ||
            cost < 0
        ) {
            throw new Error("Invalid opening stock details.");
        }

        if (qty > 0) {

            item.batches.push({
                id: purchase.id,
                qty,
                unitCost: cost,
                date: purchase.date
            });
        }

        purchase.itemName = item.name;
        purchase.total = qty * cost;
    }


    // 5. Combine normal purchases and sales.

    const events = [

        ...normalPurchases.map(purchase => ({
            kind: "purchase",
            date: purchase.date,
            id: purchase.id,
            record: purchase
        })),

        ...state.sales.map(sale => ({
            kind: "sale",
            date: sale.date,
            id: sale.id,
            record: sale
        }))

    ];


    // 6. Sort by transaction date.
    // Purchases on the same date are processed before sales.

    events.sort((a, b) => {

        const dateCompare = (a.date || "").localeCompare(b.date || "");

        if (dateCompare !== 0) return dateCompare;

        if (a.kind !== b.kind) {
            return a.kind === "purchase" ? -1 : 1;
        }

        return a.id.localeCompare(b.id);
    });


    // 7. Process all transactions.

    for (const event of events) {

        const record = event.record;

        const item = getItem(record.itemId);

        if (!item) {
            throw new Error(
                "A transaction refers to an item that no longer exists."
            );
        }


        // PURCHASE

        if (event.kind === "purchase") {

            const qty = Number(record.qty);
            const cost = Number(record.unitCost);

            if (
                !Number.isInteger(qty) ||
                qty < 1 ||
                !Number.isFinite(cost) ||
                cost < 0
            ) {
                throw new Error("Invalid purchase details.");
            }

            item.batches.push({

                id: record.id,

                qty,

                unitCost: cost,

                date: record.date

            });

            record.itemName = item.name;

            record.total = qty * cost;
        }


        // SALE

        else {

            const qty = Number(record.qty);
            const price = Number(record.unitPrice);

            if (
                !Number.isInteger(qty) ||
                qty < 1 ||
                !Number.isFinite(price) ||
                price < 0
            ) {
                throw new Error("Invalid sale details.");
            }

            let remaining = qty;

            let cost = 0;

            // FIFO: oldest available stock is used first.

            item.batches.sort((a, b) => {

                return (a.date || "").localeCompare(b.date || "");

            });


            for (const batch of item.batches) {

                if (remaining <= 0) break;

                const available = Number(batch.qty);

                const take = Math.min(available, remaining);

                batch.qty -= take;

                remaining -= take;

                cost += take * Number(batch.unitCost);
            }


            // Only reject when stock is genuinely insufficient.

            if (remaining > 0) {

                throw new Error(
                    `Not enough stock for the sale of "${item.name}" on ${record.date}. Available stock is insufficient.`
                );
            }


            // Remove empty stock batches.

            item.batches = item.batches.filter(
                batch => batch.qty > 0
            );


            // Recalculate sale details.

            record.itemName = item.name;

            record.total = qty * price;

            record.cost = cost;

            record.profit = record.total - record.cost;
        }
    }
}


// ========================================
// SAVE EDITED RECORDS
// ========================================

document.getElementById("edit-form").addEventListener("submit", e => {

    e.preventDefault();

    if (!currentEdit) return;

    const form = new FormData(e.target);

    const data = Object.fromEntries(form.entries());

    // Keep previous data safe in case validation fails.

    const snapshot = JSON.parse(JSON.stringify(state));

    try {

        const { type, id } = currentEdit;


        // EDIT ITEM

        if (type === "item") {

            const item = getItem(id);

            const name = data.name.trim();

            const code = data.code.trim();

            const sellPrice = Number(data.sellPrice);

            if (!name || !code || !Number.isFinite(sellPrice) || sellPrice < 0) {
                throw new Error("Please enter valid item details.");
            }

            const duplicate = state.items.some(i =>
                i.id !== id &&
                i.code.toLowerCase() === code.toLowerCase()
            );

            if (duplicate) {
                throw new Error("That item code is already used.");
            }

            item.name = name;

            item.code = code;

            item.sellPrice = sellPrice;

            state.purchases.forEach(p => {
                if (p.itemId === id) p.itemName = name;
            });

            state.sales.forEach(s => {
                if (s.itemId === id) s.itemName = name;
            });
        }


        // EDIT PURCHASE

        else if (type === "purchase") {

            const purchase = state.purchases.find(p => p.id === id);

            if (!purchase) {
                throw new Error("Purchase record not found.");
            }

            const qty = Number(data.qty);

            const unitCost = Number(data.unitCost);

            if (
                !Number.isInteger(qty) ||
                qty < 1 ||
                !Number.isFinite(unitCost) ||
                unitCost < 0 ||
                !data.date
            ) {
                throw new Error("Please enter valid purchase details.");
            }

            purchase.itemId = data.itemId;

            purchase.qty = qty;

            purchase.unitCost = unitCost;

            purchase.date = data.date;

            purchase.note = data.note.trim();

            // Preserve the opening-stock identity even if its note changes.
            if (isOpeningStock(snapshot.purchases.find(p => p.id === id))) {
                purchase.isOpeningStock = true;
            }

            recalculateInventory();
        }


        // EDIT SALE

        else if (type === "sale") {

            const sale = state.sales.find(s => s.id === id);

            if (!sale) {
                throw new Error("Sale record not found.");
            }

            const qty = Number(data.qty);

            const unitPrice = Number(data.unitPrice);

            if (
                !Number.isInteger(qty) ||
                qty < 1 ||
                !Number.isFinite(unitPrice) ||
                unitPrice < 0 ||
                !data.date
            ) {
                throw new Error("Please enter valid sale details.");
            }

            sale.itemId = data.itemId;

            sale.qty = qty;

            sale.unitPrice = unitPrice;

            sale.date = data.date;

            sale.note = data.note.trim();

            // Recalculate ALL stock and profits using the corrected history.
            recalculateInventory();
        }


        // SAVE ONLY AFTER ALL CHECKS PASS.

        saveState();

        closeEdit();

        renderAll();

        toast("Changes saved successfully.");

    } catch (error) {

        // Restore original data if anything goes wrong.

        state = snapshot;

        toast(error.message || "Could not save changes.");

    }
});


// ========================================
// RENDER ALL SECTIONS
// ========================================

function renderAll() {

    fillItemSelects();

    renderDashboard();

    renderItems();

    renderPurchases();

    renderSales();

    renderReports();
}


// ========================================
// DATE DEFAULTS
// ========================================

document.getElementById("purchase-date").value = today();

document.getElementById("sale-date").value = today();


// ========================================
// EXPORT BACKUP
// ========================================

document.getElementById("export-btn").addEventListener("click", () => {

    const blob = new Blob(
        [JSON.stringify(state, null, 2)],
        { type: "application/json" }
    );

    const url = URL.createObjectURL(blob);

    const a = document.createElement("a");

    a.href = url;

    a.download = `RIORA-backup-${today()}.json`;

    a.click();

    URL.revokeObjectURL(url);

    toast("Backup file downloaded.");
});


// ========================================
// IMPORT BACKUP
// ========================================

document.getElementById("import-file").addEventListener("change", async e => {

    const file = e.target.files[0];

    if (!file) return;

    try {

        const data = JSON.parse(await file.text());

        if (
            !data ||
            !Array.isArray(data.items) ||
            !Array.isArray(data.purchases) ||
            !Array.isArray(data.sales)
        ) {
            throw new Error("Invalid backup");
        }

        if (!confirm(
            "Importing will replace the data currently saved in this browser. Continue?"
        )) {
            return;
        }

        state = data;

        // Ensure older backups are recalculated using the corrected logic.

        recalculateInventory();

        saveState();

        renderAll();

        toast("Backup imported successfully.");

    } catch (error) {

        toast(error.message || "Could not import backup.");

    }

    e.target.value = "";
});


// ========================================
// FIREBASE AUTHENTICATION + REAL-TIME CLOUD SYNC
// ========================================

let authMode = "login";

const authScreen = document.getElementById("auth-screen");
const authForm = document.getElementById("auth-form");
const authToggle = document.getElementById("auth-toggle");
const authTitle = document.getElementById("auth-title");
const authDescription = document.getElementById("auth-description");
const authSubmit = document.getElementById("auth-submit");
const authMessage = document.getElementById("auth-message");

authToggle.addEventListener("click", () => {
    authMode = authMode === "login" ? "register" : "login";
    authTitle.textContent = authMode === "login" ? "Sign in to RIORA" : "Create your RIORA account";
    authDescription.textContent = authMode === "login"
        ? "Use your private account to access your business data from your phone and computer."
        : "Create a private account. Your business records will be stored under this account only.";
    authSubmit.textContent = authMode === "login" ? "Sign in" : "Create account";
    authToggle.textContent = authMode === "login"
        ? "New to RIORA? Create your account"
        : "Already have an account? Sign in";
    document.getElementById("auth-password").value = "";
    authMessage.textContent = "";
});

authForm.addEventListener("submit", async event => {
    event.preventDefault();
    authMessage.textContent = "";
    authSubmit.disabled = true;
    authSubmit.textContent = authMode === "login" ? "Signing in…" : "Creating account…";

    const email = document.getElementById("auth-email").value.trim();
    const password = document.getElementById("auth-password").value;

    try {
        if (authMode === "login") {
            await signInWithEmailAndPassword(auth, email, password);
        } else {
            await createUserWithEmailAndPassword(auth, email, password);
        }
    } catch (error) {
        console.error(error);
        const messages = {
            "auth/invalid-credential": "Email or password is incorrect.",
            "auth/email-already-in-use": "This email already has an account. Please sign in.",
            "auth/weak-password": "Please use a password with at least 6 characters.",
            "auth/invalid-email": "Please enter a valid email address.",
            "auth/operation-not-allowed": "Enable Email/Password sign-in in Firebase Authentication.",
            "auth/network-request-failed": "Network error. Check your internet connection."
        };
        authMessage.textContent = messages[error.code] || error.message || "Could not sign in.";
    } finally {
        authSubmit.disabled = false;
        authSubmit.textContent = authMode === "login" ? "Sign in" : "Create account";
    }
});

document.getElementById("logout-btn").addEventListener("click", async () => {
    await signOut(auth);
});

async function startCloudForUser(user) {
    currentUser = user;
    cloudReady = false;
    state = emptyState();
    document.getElementById("cloud-user").textContent = user.email || "Signed in";
    authScreen.classList.add("hidden");
    setConnectionStatus("Loading cloud data…", false);

    if (cloudUnsubscribe) {
        cloudUnsubscribe();
        cloudUnsubscribe = null;
    }

    const ref = doc(db, "users", user.uid, "privateData", "main");

    try {
        const existing = await getDoc(ref);

        if (!existing.exists()) {
            // One-time migration from the old localStorage-based RIORA app
            // on this browser, if the user has not yet created cloud data.
            let initial = emptyState();
            try {
                const old = localStorage.getItem(LEGACY_STORAGE_KEY);
                if (old) {
                    const parsed = JSON.parse(old);
                    if (Array.isArray(parsed.items) &&
                        Array.isArray(parsed.purchases) &&
                        Array.isArray(parsed.sales)) {
                        initial = normalizeState(parsed);
                        state = initial;
                        recalculateInventory();
                        initial = normalizeState(state);
                    }
                }
            } catch (migrationError) {
                console.warn("Legacy data migration skipped:", migrationError);
            }

            await setDoc(ref, {
                ...initial,
                updatedAt: serverTimestamp()
            });
        }

        cloudUnsubscribe = onSnapshot(ref, snapshot => {
            if (!snapshot.exists()) return;
            applyingRemoteSnapshot = true;
            state = normalizeState(snapshot.data());
            cloudReady = true;
            renderAll();
            applyingRemoteSnapshot = false;
            setConnectionStatus("Cloud synced", true);
        }, error => {
            console.error("Cloud listener error:", error);
            cloudReady = false;
            setConnectionStatus("Sync error", false);
            toast("Could not sync cloud data. Check Firestore rules.");
        });
    } catch (error) {
        console.error("Cloud initialization failed:", error);
        setConnectionStatus("Cloud connection failed", false);
        toast("Firebase setup incomplete. Check Authentication and Firestore rules.");
    }
}

onAuthStateChanged(auth, user => {
    if (user) {
        startCloudForUser(user);
    } else {
        currentUser = null;
        cloudReady = false;
        state = emptyState();
        if (cloudUnsubscribe) {
            cloudUnsubscribe();
            cloudUnsubscribe = null;
        }
        authScreen.classList.remove("hidden");
        document.getElementById("cloud-user").textContent = "";
        setConnectionStatus("Signed out", false);
        renderAll();
    }
});

// Set date defaults and initial empty rendering.
document.getElementById("purchase-date").value = today();
document.getElementById("sale-date").value = today();
renderAll();

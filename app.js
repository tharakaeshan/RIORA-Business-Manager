// Classic script (not an ES module) so index.html also works when opened
// directly from the computer (file:///...) as well as on Netlify.
(function () {

// ---- Small helpers that keep the rest of the code simple ----
const onAuthStateChanged = (a, cb) => a.onAuthStateChanged(cb);
const signInWithEmailAndPassword = (a, email, pass) => a.signInWithEmailAndPassword(email, pass);
const createUserWithEmailAndPassword = (a, email, pass) => a.createUserWithEmailAndPassword(email, pass);
const signOut = a => a.signOut();

const doc = (database, ...path) => database.doc(path.join("/"));
const wrapSnap = s => ({ exists: () => s.exists, data: () => s.data(), metadata: s.metadata });
const getDoc = async ref => wrapSnap(await ref.get());
const setDoc = (ref, data) => ref.set(data);
const deleteDoc = ref => ref.delete();
const onSnapshot = (ref, next, error) => ref.onSnapshot(s => next(wrapSnap(s)), error);
const serverTimestamp = () => firebase.firestore.FieldValue.serverTimestamp();

function newId() {
    if (window.crypto && typeof crypto.randomUUID === "function") return crypto.randomUUID();
    return "id-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
}

// ========================================
// FIREBASE
// ========================================

const firebaseConfig = {
    apiKey: "AIzaSyBQlDepPA0j_qPOv-I6QyD1uur4jdPyD8s",
    authDomain: "riora-business-manager.firebaseapp.com",
    projectId: "riora-business-manager",
    storageBucket: "riora-business-manager.firebasestorage.app",
    messagingSenderId: "832938321572",
    appId: "1:832938321572:web:fadaec7193006ca4166831",
    measurementId: "G-CYMPXNEFSY"
};

const firebaseApp = firebase.initializeApp(firebaseConfig);
const auth = firebase.auth();
const db = firebase.firestore();

const LEGACY_STORAGE_KEY = "myBusinessManager_v1";


// ========================================
// STATE
// ========================================

const today = () => {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, "0");
    const day = String(now.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
};

function emptyState() {
    return { items: [], purchases: [], sales: [], bills: [] };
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
        sales: Array.isArray(data?.sales) ? data.sales : [],
        bills: Array.isArray(data?.bills) ? data.bills : []
    };
}

function userDocRef(uid) {
    return doc(db, "users", uid, "privateData", "main");
}

function saveState() {
    if (!currentUser || !cloudReady || applyingRemoteSnapshot) return Promise.resolve();

    const ref = userDocRef(currentUser.uid);
    const payload = JSON.parse(JSON.stringify(normalizeState(state)));

    saveQueue = saveQueue
        .then(() => setDoc(ref, { ...payload, updatedAt: serverTimestamp() }))
        .then(() => scheduleBackup())
        .catch(error => {
            console.error("Cloud save failed:", error);
            toast("Cloud save failed. Check your internet and Firebase settings.");
        });

    return saveQueue;
}

function setConnectionStatus(message, isOnline = true) {
    const el = document.getElementById("connection-status");
    if (!el) return;
    el.textContent = "● " + message;
    el.style.color = isOnline ? "#15966a" : "#d64b55";
}

// ========================================
// HELPERS
// ========================================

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

let toastTimer = null;
function toast(message) {
    const el = document.getElementById("toast");
    if (!el) { console.log(message); return; }
    el.textContent = message;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 3000);
}

function getItem(id) {
    return state.items.find(item => item.id === id);
}

function itemStock(item) {
    return (item.batches || []).reduce((sum, b) => sum + Number(b.qty), 0);
}

function totalStock() {
    return state.items.reduce((sum, item) => sum + itemStock(item), 0);
}

function totalSales() {
    return state.sales.reduce((sum, s) => sum + Number(s.total || 0), 0);
}

function totalProfit() {
    return state.sales.reduce((sum, s) => sum + Number(s.profit || 0), 0);
}

function totalPurchaseCost() {
    return state.purchases.reduce((sum, p) => sum + Number(p.total || 0), 0);
}

function totalDelivery() {
    return state.sales.reduce((sum, s) => sum + Number(s.deliveryCost || 0), 0);
}

function totalCOGS() {
    return state.sales.reduce((sum, s) => sum + Number(s.cost || 0), 0);
}

function stockValue() {
    return state.items.reduce((sum, item) => {
        return sum + (item.batches || []).reduce(
            (v, b) => v + Number(b.qty) * Number(b.unitCost), 0
        );
    }, 0);
}

function formatDate(date) {
    if (!date) return "—";
    return new Date(date + "T00:00:00").toLocaleDateString("en-GB");
}

function setValue(id, value) {
    const el = document.getElementById(id);
    if (el) el.value = value;
}

function setDefaultDates() {
    setValue("purchase-date", today());
    setValue("sale-date", today());
    setValue("item-stock-date", today());
    setValue("bill-date", today());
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

    document.getElementById("page-title").textContent = titles[name] || "Dashboard";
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
    setValue("item-stock-date", today());
    modal.classList.add("show");
    document.getElementById("item-name").focus();
}

function closeModal() {
    modal.classList.remove("show");
}

document.getElementById("open-item-modal").addEventListener("click", openModal);
document.getElementById("close-item-modal").addEventListener("click", closeModal);
document.getElementById("cancel-item").addEventListener("click", closeModal);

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
    const openingDate = document.getElementById("item-stock-date").value;

    if (
        !name ||
        !Number.isInteger(qty) || qty < 0 ||
        !Number.isFinite(cost) || cost < 0 ||
        !Number.isFinite(sell) || sell < 0 ||
        !openingDate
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
        id: newId(),
        name,
        code,
        sellPrice: sell,
        batches: []
    };

    if (qty > 0) {
        item.batches.push({
            id: newId(),
            qty,
            unitCost: cost,
            date: openingDate
        });
    }

    state.items.push(item);

    if (qty > 0) {
        // Opening stock purchase eke id eka = batch id eka (recalculate ekedi match wenna)
        state.purchases.unshift({
            id: item.batches[0].id,
            itemId: item.id,
            itemName: name,
            qty,
            unitCost: cost,
            total: qty * cost,
            date: openingDate,
            note: "Opening stock",
            isOpeningStock: true
        });
    }

    saveState();

    e.target.reset();
    setValue("item-qty", 0);
    setValue("item-cost", 0);
    setValue("item-sell", 0);
    setValue("item-stock-date", today());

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
            ${escapeHTML(item.name)} (${escapeHTML(item.code)}) — ${itemStock(item)} in stock
        </option>
    `).join("");

    ["purchase-item", "sale-item"].forEach(id => {
        const select = document.getElementById(id);
        if (!select) return;

        const oldValue = select.value;
        select.innerHTML = '<option value="">Choose an item</option>' + options;

        if (state.items.some(i => i.id === oldValue)) {
            select.value = oldValue;
        }
    });

    updateSaleHint();
}

function updateSaleHint() {
    const item = getItem(document.getElementById("sale-item").value);

    document.getElementById("sale-stock-hint").textContent = item
        ? `Available stock: ${itemStock(item)} units. Usual selling price: ${money(item.sellPrice)} per unit.`
        : "Select an item to see available stock.";
}

document.getElementById("sale-item").addEventListener("change", () => {
    const item = getItem(document.getElementById("sale-item").value);
    // Usual selling price eka auto fill karanawa (price eka hisa nam withrai)
    const priceInput = document.getElementById("sale-price");
    if (item && priceInput && !priceInput.value) {
        priceInput.value = item.sellPrice;
    }
    updateSaleHint();
});

// ========================================
// ADD PURCHASE
// ========================================

document.getElementById("purchase-form").addEventListener("submit", e => {
    e.preventDefault();

    const item = getItem(document.getElementById("purchase-item").value);
    const qty = Number(document.getElementById("purchase-qty").value);
    const price = Number(document.getElementById("purchase-price").value);
    const date = document.getElementById("purchase-date").value;
    const note = document.getElementById("purchase-note").value.trim();

    if (!item) {
        toast("Please add and select an item first.");
        return;
    }

    if (!Number.isInteger(qty) || qty < 1 || !Number.isFinite(price) || price < 0 || !date) {
        toast("Please enter valid purchase details.");
        return;
    }

    const id = newId();

    item.batches = item.batches || [];
    item.batches.push({ id, qty, unitCost: price, date });

    state.purchases.unshift({
        id,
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
    setValue("purchase-date", today());

    renderAll();

    toast("Purchase saved. Stock increased.");
});

// ========================================
// ADD SALE (FIFO)
// ========================================

document.getElementById("sale-form").addEventListener("submit", e => {
    e.preventDefault();

    const item = getItem(document.getElementById("sale-item").value);
    const qty = Number(document.getElementById("sale-qty").value);
    const price = Number(document.getElementById("sale-price").value);
    const deliveryCost = Number(document.getElementById("sale-delivery").value || 0);
    const date = document.getElementById("sale-date").value;
    const note = document.getElementById("sale-note").value.trim();

    if (!item) {
        toast("Please add and select an item first.");
        return;
    }

    if (
        !Number.isInteger(qty) || qty < 1 ||
        !Number.isFinite(price) || price < 0 ||
        !Number.isFinite(deliveryCost) || deliveryCost < 0 ||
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
        if (remaining <= 0) break;

        const take = Math.min(Number(batch.qty), remaining);

        batch.qty -= take;
        remaining -= take;
        cost += take * Number(batch.unitCost);
    }

    item.batches = item.batches.filter(b => Number(b.qty) > 0);

    const total = qty * price;
    const profit = total - cost - deliveryCost;

    state.sales.unshift({
        id: newId(),
        itemId: item.id,
        itemName: item.name,
        qty,
        unitPrice: price,
        total,
        cost,
        deliveryCost,
        profit,
        date,
        note
    });

    saveState();

    e.target.reset();
    setValue("sale-delivery", 0);
    setValue("sale-date", today());

    renderAll();

    toast("Sale saved. Stock updated.");
});

// ========================================
// ACTION BUTTONS (EDIT + DELETE)
// ========================================

function actionButtons(type, id) {
    return `
        <div class="action-group">
            <button class="action-button" data-edit-type="${type}" data-id="${id}">Edit</button>
            <button class="action-button danger" data-delete-type="${type}" data-id="${id}">Delete</button>
        </div>
    `;
}

// ========================================
// TABLE FUNCTION
// ========================================

function table(headers, rows) {
    return `
        <table>
            <thead>
                <tr>${headers.map(h => `<th>${h}</th>`).join("")}</tr>
            </thead>
            <tbody>
                ${rows.map(row => `
                    <tr>
                        ${row.map((cell, index) => `
                            <td data-label="${escapeHTML(headers[index] || "")}">${cell}</td>
                        `).join("")}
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
    document.getElementById("stat-cash").textContent = money(totalSales() - totalDelivery()
        - state.purchases.filter(p => !isOpeningStock(p)).reduce((sum, p) => sum + Number(p.total || 0), 0));
    document.getElementById("stat-stock").textContent = totalStock().toLocaleString();
    document.getElementById("stat-sales").textContent = money(totalSales());
    document.getElementById("stat-profit").textContent = money(totalProfit());

    const recent = state.sales.slice(0, 5);

    document.getElementById("recent-sales").innerHTML = recent.length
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

    document.getElementById("low-stock-list").innerHTML = low.length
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
    const q = document.getElementById("item-search").value.trim().toLowerCase();

    const items = state.items.filter(item =>
        item.name.toLowerCase().includes(q) ||
        item.code.toLowerCase().includes(q)
    );

    document.getElementById("item-count").textContent = `${items.length} item(s)`;

    document.getElementById("items-table").innerHTML = items.length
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
                    actionButtons("item", item.id)
                ];
            })
        )
        : '<div class="empty">No items found. Add your first item to get started.</div>';
}

document.getElementById("item-search").addEventListener("input", renderItems);

// ========================================
// PURCHASE HISTORY
// ========================================

function renderPurchases() {
    document.getElementById("purchases-table").innerHTML = state.purchases.length
        ? table(
            ["Date", "Item", "Qty", "Buying price", "Total", "Note", "Bill", "Action"],
            state.purchases.map(p => [
                formatDate(p.date),
                escapeHTML(p.itemName),
                p.qty,
                money(p.unitCost),
                money(p.total),
                escapeHTML(p.note || "—"),
                billButtonsForDate(p.date),
                actionButtons("purchase", p.id)
            ])
        )
        : '<div class="empty">No purchases recorded yet.</div>';
}

// ========================================
// SALES HISTORY
// ========================================

function renderSales() {
    document.getElementById("sales-table").innerHTML = state.sales.length
        ? table(
            ["Date", "Item", "Qty", "Selling price", "Sales total", "Cost", "Delivery", "Profit", "Action"],
            state.sales.map(s => [
                formatDate(s.date),
                escapeHTML(s.itemName),
                s.qty,
                money(s.unitPrice),
                money(s.total),
                money(s.cost),
                money(s.deliveryCost || 0),
                `<span class="${s.profit >= 0 ? "positive" : ""}">${money(s.profit)}</span>`,
                actionButtons("sale", s.id)
            ])
        )
        : '<div class="empty">No sales recorded yet.</div>';
}

// ========================================
// REPORTS
// ========================================

function renderCashInHand() {
    const sales = totalSales();
    const delivery = totalDelivery();
    // Opening stock eka oyage salli walin, ewa adu karanne na
    const reinvested = state.purchases
        .filter(p => !isOpeningStock(p))
        .reduce((sum, p) => sum + Number(p.total || 0), 0);
    const own = state.purchases
        .filter(isOpeningStock)
        .reduce((sum, p) => sum + Number(p.total || 0), 0);

    document.getElementById("cash-in-hand").textContent = money(sales - delivery - reinvested);
    document.getElementById("cash-table").innerHTML = table(
        ["Detail", "Amount"],
        [
            ["Total sales", money(sales)],
            ["Less: delivery costs", "- " + money(delivery)],
            ["Less: stock bought with business money", "- " + money(reinvested)],
            ["<strong>Cash in hand</strong>", "<strong>" + money(sales - delivery - reinvested) + "</strong>"],
            ["Opening stock paid with your own money (not deducted)", money(own)]
        ]
    );
}

function renderReports() {
    document.getElementById("report-purchases").textContent = money(totalPurchaseCost());
    document.getElementById("report-sales").textContent = money(totalSales());
    document.getElementById("report-cogs").textContent = money(totalCOGS());
    document.getElementById("report-delivery").textContent = money(totalDelivery());
    document.getElementById("report-profit").textContent = money(totalProfit());
    document.getElementById("stock-value").textContent = money(stockValue());
    renderCashInHand();

    document.getElementById("profit-table").innerHTML = state.sales.length
        ? table(
            ["Date", "Item", "Sales value", "Stock cost", "Delivery", "Net profit"],
            state.sales.map(s => [
                formatDate(s.date),
                escapeHTML(s.itemName),
                money(s.total),
                money(s.cost),
                money(s.deliveryCost || 0),
                `<span class="${s.profit >= 0 ? "positive" : ""}">${money(s.profit)}</span>`
            ])
        )
        : '<div class="empty">Profit details will appear after you record sales.</div>';
}

// ========================================
// RENDER ALL
// ========================================

function renderAll() {
    fillItemSelects();
    renderDashboard();
    renderItems();
    renderPurchases();
    renderBills();
    renderSales();
    renderReports();
    if (openBillId) renderBillViewer();
}

// ========================================
// EDIT SYSTEM
// ========================================

const editModal = document.getElementById("edit-modal");
let currentEdit = null;

function itemOptions(selectedId) {
    return state.items.map(i => `
        <option value="${i.id}" ${i.id === selectedId ? "selected" : ""}>
            ${escapeHTML(i.name)} (${escapeHTML(i.code)})
        </option>
    `).join("");
}

function openEdit(type, id) {
    const record = type === "item"
        ? getItem(id)
        : type === "purchase"
            ? state.purchases.find(x => x.id === id)
            : type === "bill"
                ? state.bills.find(x => x.id === id)
                : state.sales.find(x => x.id === id);

    if (!record) return;

    currentEdit = { type, id };

    const fields = document.getElementById("edit-fields");
    const title = document.getElementById("edit-modal-title");
    const desc = document.getElementById("edit-modal-description");

    if (type === "item") {
        title.textContent = "Edit item";
        desc.textContent = "Change the product name, code or usual selling price.";

        fields.innerHTML = `
            <label>Item name
                <input name="name" required maxlength="80" value="${escapeHTML(record.name)}">
            </label>
            <label>Item code
                <input name="code" required maxlength="30" value="${escapeHTML(record.code)}">
            </label>
            <label>Usual selling price (Rs.)
                <input name="sellPrice" type="number" min="0" step="0.01" required value="${record.sellPrice}">
            </label>
            <p class="form-note">Stock quantities and past transaction prices are not changed.</p>
        `;
    } else if (type === "bill") {
        title.textContent = "Edit bill";
        desc.textContent = "Change the bill date, shop name or note.";

        fields.innerHTML = `
            <label>Bill date
                <input name="date" type="date" required value="${record.date}">
            </label>
            <label>Shop name
                <input name="shop" maxlength="60" value="${escapeHTML(record.shop || "")}">
            </label>
            <label>Note
                <input name="note" maxlength="120" value="${escapeHTML(record.note || "")}">
            </label>
            <p class="form-note">Use the same date as the stock purchase so the bill shows up in Purchase history.</p>
        `;
    } else if (type === "purchase") {
        title.textContent = "Edit purchase";
        desc.textContent = "Correct the purchase date, quantity, buying price or note.";

        fields.innerHTML = `
            <label>Item
                <select name="itemId" required>${itemOptions(record.itemId)}</select>
            </label>
            <label>Quantity
                <input name="qty" type="number" min="1" step="1" required value="${record.qty}">
            </label>
            <label>Buying price per unit (Rs.)
                <input name="unitCost" type="number" min="0" step="0.01" required value="${record.unitCost}">
            </label>
            <label>Purchase date
                <input name="date" type="date" required value="${record.date}">
            </label>
            <label>Note
                <input name="note" maxlength="120" value="${escapeHTML(record.note || "")}">
            </label>
            <p class="form-note">
                Stock and sale profits will be recalculated automatically.
                Saving is blocked if the edited history would create negative stock.
            </p>
        `;
    } else {
        title.textContent = "Edit sale";
        desc.textContent = "Correct the item, quantity, selling price or sale date.";

        fields.innerHTML = `
            <label>Item
                <select name="itemId" required>${itemOptions(record.itemId)}</select>
            </label>
            <label>Quantity
                <input name="qty" type="number" min="1" step="1" required value="${record.qty}">
            </label>
            <label>Selling price per unit (Rs.)
                <input name="unitPrice" type="number" min="0" step="0.01" required value="${record.unitPrice}">
            </label>
            <label>Delivery cost (Rs.)
                <input name="deliveryCost" type="number" min="0" step="0.01" value="${record.deliveryCost || 0}">
            </label>
            <label>Sale date
                <input name="date" type="date" required value="${record.date}">
            </label>
            <label>Note
                <input name="note" maxlength="120" value="${escapeHTML(record.note || "")}">
            </label>
            <p class="form-note">
                Stock cost and profit will be recalculated automatically.
                Saving is blocked if the edited history would create negative stock.
            </p>
        `;
    }

    editModal.classList.add("show");
}

function closeEdit() {
    editModal.classList.remove("show");
    currentEdit = null;
}

document.getElementById("close-edit-modal").addEventListener("click", closeEdit);
document.getElementById("cancel-edit").addEventListener("click", closeEdit);

editModal.addEventListener("click", e => {
    if (e.target === editModal) closeEdit();
});

document.addEventListener("click", e => {
    const button = e.target.closest("[data-edit-type]");
    if (button) openEdit(button.dataset.editType, button.dataset.id);
});

// ========================================
// RECALCULATE STOCK + PROFIT FROM HISTORY
// ========================================

function isOpeningStock(purchase) {
    return purchase.isOpeningStock === true ||
        String(purchase.note || "").trim().toLowerCase() === "opening stock";
}

function recalculateInventory() {
    state.items.forEach(item => { item.batches = []; });

    const openingPurchases = state.purchases.filter(isOpeningStock);
    const normalPurchases = state.purchases.filter(p => !isOpeningStock(p));

    // Opening stock eka anith transaction walata kalin thiyenawa

    for (const purchase of openingPurchases) {
        const item = getItem(purchase.itemId);

        if (!item) throw new Error("An opening stock record refers to a missing item.");

        const qty = Number(purchase.qty);
        const cost = Number(purchase.unitCost);

        if (!Number.isInteger(qty) || qty < 0 || !Number.isFinite(cost) || cost < 0) {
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

    const events = [
        ...normalPurchases.map(p => ({ kind: "purchase", date: p.date, id: p.id, record: p })),
        ...state.sales.map(s => ({ kind: "sale", date: s.date, id: s.id, record: s }))
    ];

    // Date eken sort. Eka dawasaka purchase, sale walata kalin.

    events.sort((a, b) => {
        const dateCompare = (a.date || "").localeCompare(b.date || "");
        if (dateCompare !== 0) return dateCompare;
        if (a.kind !== b.kind) return a.kind === "purchase" ? -1 : 1;
        return String(a.id).localeCompare(String(b.id));
    });

    for (const event of events) {
        const record = event.record;
        const item = getItem(record.itemId);

        if (!item) throw new Error("A transaction refers to an item that no longer exists.");

        if (event.kind === "purchase") {
            const qty = Number(record.qty);
            const cost = Number(record.unitCost);

            if (!Number.isInteger(qty) || qty < 1 || !Number.isFinite(cost) || cost < 0) {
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
        } else {
            const qty = Number(record.qty);
            const price = Number(record.unitPrice);
            const delivery = Number(record.deliveryCost || 0);

            if (
                !Number.isInteger(qty) || qty < 1 ||
                !Number.isFinite(price) || price < 0 ||
                !Number.isFinite(delivery) || delivery < 0
            ) {
                throw new Error("Invalid sale details.");
            }

            let remaining = qty;
            let cost = 0;

            // FIFO: palaweni stock eka mulinma

            item.batches.sort((a, b) => (a.date || "").localeCompare(b.date || ""));

            for (const batch of item.batches) {
                if (remaining <= 0) break;

                const take = Math.min(Number(batch.qty), remaining);

                batch.qty -= take;
                remaining -= take;
                cost += take * Number(batch.unitCost);
            }

            if (remaining > 0) {
                throw new Error(
                    `Not enough stock for the sale of "${item.name}" on ${formatDate(record.date)}.`
                );
            }

            item.batches = item.batches.filter(b => Number(b.qty) > 0);

            record.itemName = item.name;
            record.total = qty * price;
            record.cost = cost;
            record.deliveryCost = delivery;
            record.profit = record.total - cost - delivery;
        }
    }
}

// ========================================
// DELETE RECORDS
// ========================================

function deleteRecord(type, id) {
    const snapshot = JSON.parse(JSON.stringify(state));

    try {
        if (type === "sale") {
            const sale = state.sales.find(s => s.id === id);
            if (!sale) throw new Error("Sale record not found.");

            const ok = confirm(
                `Delete this sale?\n\n${sale.itemName} x ${sale.qty} (${formatDate(sale.date)})\n\nThe sold units will be added back to stock.`
            );
            if (!ok) return;

            state.sales = state.sales.filter(s => s.id !== id);
            recalculateInventory();

        } else if (type === "purchase") {
            const purchase = state.purchases.find(p => p.id === id);
            if (!purchase) throw new Error("Purchase record not found.");

            const ok = confirm(
                `Delete this purchase?\n\n${purchase.itemName} x ${purchase.qty} (${formatDate(purchase.date)})\n\nThe stock from this purchase will be removed.`
            );
            if (!ok) return;

            state.purchases = state.purchases.filter(p => p.id !== id);

            // Stock negative wenawanam (e kiyanne e stock eken sales kala nam) rollback wenawa
            recalculateInventory();

        } else if (type === "item") {
            const item = getItem(id);
            if (!item) throw new Error("Item not found.");

            const hasSales = state.sales.some(s => s.itemId === id);

            if (hasSales) {
                throw new Error(
                    "This item has sales records. Delete those sales first, then delete the item."
                );
            }

            const purchaseCount = state.purchases.filter(p => p.itemId === id).length;

            const ok = confirm(
                `Delete "${item.name}"?` +
                (purchaseCount
                    ? `\n\nIts ${purchaseCount} purchase record(s) and stock will also be deleted.`
                    : "")
            );
            if (!ok) return;

            state.items = state.items.filter(i => i.id !== id);
            state.purchases = state.purchases.filter(p => p.itemId !== id);

            recalculateInventory();
        }

        saveState();
        renderAll();

        toast("Deleted successfully.");

    } catch (error) {
        state = snapshot;
        renderAll();
        toast(error.message || "Unable to delete.");
    }
}

document.addEventListener("click", e => {
    const button = e.target.closest("[data-delete-type]");

    if (button) {
        deleteRecord(button.dataset.deleteType, button.dataset.id);
    }
});

// ========================================
// SAVE EDITED RECORDS
// ========================================

document.getElementById("edit-form").addEventListener("submit", e => {
    e.preventDefault();

    if (!currentEdit) return;

    const data = Object.fromEntries(new FormData(e.target).entries());

    // Validation fail unoth palaweni data ekata yanna

    const snapshot = JSON.parse(JSON.stringify(state));

    try {
        const { type, id } = currentEdit;

        if (type === "item") {
            const item = getItem(id);

            const name = data.name.trim();
            const code = data.code.trim();
            const sellPrice = Number(data.sellPrice);

            if (!name || !code || !Number.isFinite(sellPrice) || sellPrice < 0) {
                throw new Error("Please enter valid item details.");
            }

            const duplicate = state.items.some(i =>
                i.id !== id && i.code.toLowerCase() === code.toLowerCase()
            );

            if (duplicate) throw new Error("That item code is already used.");

            item.name = name;
            item.code = code;
            item.sellPrice = sellPrice;

            state.purchases.forEach(p => { if (p.itemId === id) p.itemName = name; });
            state.sales.forEach(s => { if (s.itemId === id) s.itemName = name; });

        } else if (type === "purchase") {
            const purchase = state.purchases.find(p => p.id === id);

            if (!purchase) throw new Error("Purchase record not found.");

            const qty = Number(data.qty);
            const unitCost = Number(data.unitCost);

            if (!Number.isInteger(qty) || qty < 1 || !Number.isFinite(unitCost) || unitCost < 0 || !data.date) {
                throw new Error("Please enter valid purchase details.");
            }

            const wasOpening = isOpeningStock(purchase);

            purchase.itemId = data.itemId;
            purchase.qty = qty;
            purchase.unitCost = unitCost;
            purchase.date = data.date;
            purchase.note = data.note.trim();

            // Opening stock eka edit kalath opening stock widihatama thiyenna

            purchase.isOpeningStock = wasOpening;

            recalculateInventory();

        } else if (type === "bill") {
            const bill = state.bills.find(b => b.id === id);

            if (!bill) throw new Error("Bill not found.");
            if (!data.date) throw new Error("Please choose the bill date.");

            bill.date = data.date;
            bill.shop = (data.shop || "").trim();
            bill.note = (data.note || "").trim();

        } else if (type === "sale") {
            const sale = state.sales.find(s => s.id === id);

            if (!sale) throw new Error("Sale record not found.");

            const qty = Number(data.qty);
            const unitPrice = Number(data.unitPrice);
            const deliveryCost = Number(data.deliveryCost || 0);

            if (
                !Number.isInteger(qty) || qty < 1 ||
                !Number.isFinite(unitPrice) || unitPrice < 0 ||
                !Number.isFinite(deliveryCost) || deliveryCost < 0 ||
                !data.date
            ) {
                throw new Error("Please enter valid sale details.");
            }

            sale.itemId = data.itemId;
            sale.qty = qty;
            sale.unitPrice = unitPrice;
            sale.deliveryCost = deliveryCost;
            sale.date = data.date;
            sale.note = data.note.trim();

            recalculateInventory();
        }

        saveState();
        renderAll();
        closeEdit();

        toast("Changes saved successfully.");

    } catch (error) {
        state = snapshot;
        renderAll();
        toast(error.message || "Unable to save changes.");
    }
});

// ========================================
// PURCHASE BILLS (PHOTOS)
// ========================================

const MAX_BILL_PHOTOS = 4;
const MAX_PHOTO_CHARS = 850000; // keeps every photo safely under Firestore's 1 MB document limit
const photoCache = new Map();
let pendingBillFiles = [];
let pendingPreviewUrls = [];
let openBillId = null;
let addPhotosBillId = null;

function photoRef(photoId) {
    return doc(db, "users", currentUser.uid, "privateData", "billphoto_" + photoId);
}

async function compressImage(file) {
    const url = URL.createObjectURL(file);

    try {
        const img = await new Promise((resolve, reject) => {
            const image = new Image();
            image.onload = () => resolve(image);
            image.onerror = () => reject(new Error("Could not read one of the photos."));
            image.src = url;
        });

        let maxSide = 1600;
        let quality = 0.75;

        for (let attempt = 0; attempt < 6; attempt++) {
            const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
            const canvas = document.createElement("canvas");
            canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
            canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));

            const ctx = canvas.getContext("2d");
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

            const dataUrl = canvas.toDataURL("image/jpeg", quality);
            if (dataUrl.length <= MAX_PHOTO_CHARS) return dataUrl;

            quality = Math.max(0.5, quality - 0.08);
            maxSide = Math.round(maxSide * 0.85);
        }

        throw new Error("A photo is too large to save. Try a smaller photo.");
    } finally {
        URL.revokeObjectURL(url);
    }
}

async function uploadPhotos(files) {
    const ids = [];

    try {
        for (const file of files) {
            const dataUrl = await compressImage(file);
            const id = newId();

            await setDoc(photoRef(id), { data: dataUrl, createdAt: serverTimestamp() });

            photoCache.set(id, dataUrl);
            ids.push(id);
        }
    } catch (error) {
        await Promise.all(ids.map(id => deleteDoc(photoRef(id)).catch(() => {})));
        throw error;
    }

    return ids;
}

async function getPhotoData(photoId) {
    if (photoCache.has(photoId)) return photoCache.get(photoId);

    const snap = await getDoc(photoRef(photoId));
    if (!snap.exists()) throw new Error("Photo not found.");

    const data = snap.data().data;
    photoCache.set(photoId, data);
    return data;
}

function billsForDate(date) {
    return state.bills.filter(b => b.date === date);
}

function billButtonsForDate(date) {
    const bills = billsForDate(date);
    if (!bills.length) return "—";

    return bills.map((b, i) => `
        <button class="action-button" data-view-bill="${b.id}">
            ${bills.length > 1 ? "Bill " + (i + 1) : "View bill"}
        </button>
    `).join(" ");
}

function renderBills() {
    const bills = [...state.bills].sort((a, b) => (b.date || "").localeCompare(a.date || ""));

    document.getElementById("bills-table").innerHTML = bills.length
        ? table(
            ["Date", "Shop", "Note", "Photos", "Purchases that day", "Action"],
            bills.map(b => [
                formatDate(b.date),
                escapeHTML(b.shop || "—"),
                escapeHTML(b.note || "—"),
                (b.photoIds || []).length,
                state.purchases.filter(p => p.date === b.date).length,
                `<div class="action-group">
                    <button class="action-button" data-view-bill="${b.id}">View</button>
                    <button class="action-button" data-bill-add="${b.id}">Add photo</button>
                    <button class="action-button" data-edit-type="bill" data-id="${b.id}">Edit</button>
                    <button class="action-button danger" data-bill-delete="${b.id}">Delete</button>
                </div>`
            ])
        )
        : '<div class="empty">No bills uploaded yet.</div>';
}

// ---- Pick photos for a new bill ----

function renderPendingPreviews() {
    pendingPreviewUrls.forEach(u => URL.revokeObjectURL(u));
    pendingPreviewUrls = pendingBillFiles.map(f => URL.createObjectURL(f));

    document.getElementById("bill-previews").innerHTML = pendingBillFiles.map((f, i) => `
        <div class="bill-thumb">
            <img src="${pendingPreviewUrls[i]}" alt="Bill photo ${i + 1}">
            <button type="button" data-remove-pending="${i}" aria-label="Remove photo">×</button>
        </div>
    `).join("");

    document.getElementById("bill-pick-count").textContent =
        `${pendingBillFiles.length} / ${MAX_BILL_PHOTOS} photos`;
}

document.getElementById("bill-pick-btn").addEventListener("click", () => {
    document.getElementById("bill-files").click();
});

document.getElementById("bill-files").addEventListener("change", e => {
    const files = [...e.target.files];
    e.target.value = "";

    const room = MAX_BILL_PHOTOS - pendingBillFiles.length;

    if (files.length > room) {
        toast(`You can add only ${MAX_BILL_PHOTOS} photos to one bill.`);
    }

    pendingBillFiles.push(...files.slice(0, Math.max(room, 0)));
    renderPendingPreviews();
});

document.getElementById("bill-previews").addEventListener("click", e => {
    const button = e.target.closest("[data-remove-pending]");
    if (!button) return;

    pendingBillFiles.splice(Number(button.dataset.removePending), 1);
    renderPendingPreviews();
});

document.getElementById("bill-form").addEventListener("submit", async e => {
    e.preventDefault();

    if (!currentUser || !cloudReady) {
        toast("Not connected to the cloud yet. Please wait a moment.");
        return;
    }

    const date = document.getElementById("bill-date").value;
    const shop = document.getElementById("bill-shop").value.trim();
    const note = document.getElementById("bill-note").value.trim();

    if (!date) {
        toast("Please choose the bill date.");
        return;
    }

    if (!pendingBillFiles.length) {
        toast("Please add at least one photo of the bill.");
        return;
    }

    const button = document.getElementById("bill-submit");
    button.disabled = true;
    button.textContent = "Uploading…";

    try {
        const photoIds = await uploadPhotos(pendingBillFiles);

        state.bills.unshift({
            id: newId(),
            date,
            shop,
            note,
            photoIds
        });

        saveState();

        e.target.reset();
        pendingBillFiles = [];
        renderPendingPreviews();
        setValue("bill-date", today());

        renderAll();
        toast("Bill saved.");
    } catch (error) {
        console.error(error);
        toast(error.message || "Could not save the bill. Try again.");
    } finally {
        button.disabled = false;
        button.textContent = "Save bill";
    }
});

// ---- Add photos to an existing bill ----

const addPhotosInput = document.createElement("input");
addPhotosInput.type = "file";
addPhotosInput.accept = "image/*";
addPhotosInput.multiple = true;
addPhotosInput.hidden = true;
document.body.appendChild(addPhotosInput);

addPhotosInput.addEventListener("change", async () => {
    const files = [...addPhotosInput.files];
    addPhotosInput.value = "";

    const bill = state.bills.find(b => b.id === addPhotosBillId);
    if (!bill || !files.length) return;

    if (!currentUser || !cloudReady) {
        toast("Not connected to the cloud yet.");
        return;
    }

    const room = MAX_BILL_PHOTOS - (bill.photoIds || []).length;

    if (room <= 0) {
        toast(`This bill already has ${MAX_BILL_PHOTOS} photos.`);
        return;
    }

    if (files.length > room) toast(`Only ${room} more photo(s) can be added to this bill.`);

    toast("Uploading…");

    try {
        const ids = await uploadPhotos(files.slice(0, room));
        bill.photoIds = [...(bill.photoIds || []), ...ids];

        saveState();
        renderAll();
        toast("Photo added to the bill.");
    } catch (error) {
        console.error(error);
        toast(error.message || "Could not upload the photo.");
    }
});

// ---- View a bill ----

const billModal = document.getElementById("bill-modal");

function closeBillViewer() {
    billModal.classList.remove("show");
    openBillId = null;
}

function renderBillViewer() {
    const bill = state.bills.find(b => b.id === openBillId);

    if (!bill) {
        closeBillViewer();
        return;
    }

    document.getElementById("bill-modal-title").textContent = "Bill · " + formatDate(bill.date);
    document.getElementById("bill-modal-sub").textContent =
        [bill.shop, bill.note].filter(Boolean).join(" — ") || "Purchase bill";

    const purchases = state.purchases.filter(p => p.date === bill.date);

    document.getElementById("bill-modal-purchases").innerHTML = purchases.length
        ? `Stock added on this date:<ul>${purchases.map(p =>
            `<li>${escapeHTML(p.itemName)} × ${p.qty} — ${money(p.total)}</li>`
        ).join("")}</ul>`
        : "No stock purchases are recorded on this date yet.";

    const photos = document.getElementById("bill-modal-photos");

    photos.innerHTML = (bill.photoIds || []).map(id => `
        <div class="bill-photo" data-photo="${id}">
            <div class="photo-loading">Loading photo…</div>
            <div class="bill-photo-actions">
                <button class="action-button danger" data-remove-photo="${id}">Remove photo</button>
            </div>
        </div>
    `).join("");

    (bill.photoIds || []).forEach(async id => {
        const box = photos.querySelector(`[data-photo="${id}"]`);
        if (!box) return;

        try {
            const data = await getPhotoData(id);
            const loading = box.querySelector(".photo-loading");
            if (loading) loading.outerHTML = `<img src="${data}" alt="Bill photo">`;
        } catch {
            const loading = box.querySelector(".photo-loading");
            if (loading) loading.textContent = "Could not load this photo.";
        }
    });
}

function openBillViewer(id) {
    openBillId = id;
    renderBillViewer();
    if (openBillId) billModal.classList.add("show");
}

document.getElementById("close-bill-modal").addEventListener("click", closeBillViewer);

billModal.addEventListener("click", e => {
    if (e.target === billModal) closeBillViewer();
});

// ---- Delete bill / remove photo ----

async function deleteBill(id) {
    const bill = state.bills.find(b => b.id === id);
    if (!bill) return;

    if (!confirm(`Delete the bill from ${formatDate(bill.date)} and its ${(bill.photoIds || []).length} photo(s)?`)) return;

    const ids = bill.photoIds || [];

    state.bills = state.bills.filter(b => b.id !== id);
    if (openBillId === id) closeBillViewer();

    saveState();
    renderAll();

    await Promise.all(ids.map(pid => deleteDoc(photoRef(pid)).catch(() => {})));
    ids.forEach(pid => photoCache.delete(pid));

    toast("Bill deleted.");
}

async function removePhoto(photoId) {
    const bill = state.bills.find(b => (b.photoIds || []).includes(photoId));
    if (!bill) return;

    if (bill.photoIds.length === 1) {
        toast("A bill needs at least one photo. Delete the whole bill instead.");
        return;
    }

    if (!confirm("Remove this photo from the bill?")) return;

    bill.photoIds = bill.photoIds.filter(id => id !== photoId);

    saveState();
    renderAll();

    await deleteDoc(photoRef(photoId)).catch(() => {});
    photoCache.delete(photoId);

    toast("Photo removed.");
}

document.addEventListener("click", e => {
    const view = e.target.closest("[data-view-bill]");
    if (view) return openBillViewer(view.dataset.viewBill);

    const add = e.target.closest("[data-bill-add]");
    if (add) {
        addPhotosBillId = add.dataset.billAdd;
        addPhotosInput.click();
        return;
    }

    const del = e.target.closest("[data-bill-delete]");
    if (del) return deleteBill(del.dataset.billDelete);

    const remove = e.target.closest("[data-remove-photo]");
    if (remove) return removePhoto(remove.dataset.removePhoto);

    const img = e.target.closest(".bill-photo img");
    if (img) img.closest(".bill-photo").classList.toggle("zoomed");
});

// ========================================
// AUTO BACKUP TO A FOLDER ON THIS COMPUTER
// ========================================

const backupBtn = document.getElementById("backup-folder-btn");
let backupDir = null;        // folder handle with permission
let pendingBackupDir = null; // saved folder that needs one click to allow again
let backupTimer = null;
let backupRunning = false;
let backupAgain = false;
let lastBackupText = "";

function idbOpen() {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open("riora-local", 1);
        req.onupgradeneeded = () => req.result.createObjectStore("kv");
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

async function idbGet(key) {
    const dbi = await idbOpen();
    return new Promise((resolve, reject) => {
        const req = dbi.transaction("kv").objectStore("kv").get(key);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

async function idbSet(key, value) {
    const dbi = await idbOpen();
    return new Promise((resolve, reject) => {
        const tx = dbi.transaction("kv", "readwrite");
        tx.objectStore("kv").put(value, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
}

function updateBackupButton(extra) {
    if (!backupBtn) return;

    if (backupDir) {
        backupBtn.textContent = "✓ Backup folder" + (lastBackupText ? " · " + lastBackupText : "");
        backupBtn.title = extra || "Every change is saved to your chosen folder automatically.";
    } else if (pendingBackupDir) {
        backupBtn.textContent = "Allow backup folder";
        backupBtn.title = "Click once to allow saving to your backup folder again.";
    } else {
        backupBtn.textContent = "Set backup folder";
        backupBtn.title = "Choose a folder on this computer. All data and bill photos are saved there automatically.";
    }
}

async function writeBackupFile(dir, name, content) {
    const handle = await dir.getFileHandle(name, { create: true });
    const writable = await handle.createWritable();
    await writable.write(content);
    await writable.close();
}

async function fileExists(dir, name) {
    try {
        await dir.getFileHandle(name);
        return true;
    } catch (error) {
        if (error.name === "NotFoundError") return false;
        throw error;
    }
}

async function runBackup() {
    if (!backupDir || !cloudReady || !currentUser) return;

    if (backupRunning) {
        backupAgain = true;
        return;
    }

    backupRunning = true;

    try {
        const json = JSON.stringify({
            exportedAt: new Date().toISOString(),
            ...normalizeState(state)
        }, null, 2);

        await writeBackupFile(backupDir, "riora-latest.json", json);
        await writeBackupFile(backupDir, `riora-backup-${today()}.json`, json);

        const photosDir = await backupDir.getDirectoryHandle("photos", { create: true });
        const ids = state.bills.flatMap(b => b.photoIds || []);

        for (const id of ids) {
            try {
                if (await fileExists(photosDir, id + ".jpg")) continue;

                const data = await getPhotoData(id);
                const blob = await (await fetch(data)).blob();
                await writeBackupFile(photosDir, id + ".jpg", blob);
            } catch (error) {
                if (error.name === "NotAllowedError" || error.name === "SecurityError") throw error;
                console.warn("Photo backup skipped:", id, error);
            }
        }

        const now = new Date();
        lastBackupText = now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
        updateBackupButton();
    } catch (error) {
        console.error("Backup failed:", error);

        if (error.name === "NotAllowedError" || error.name === "SecurityError" || error.name === "NotFoundError") {
            pendingBackupDir = backupDir;
            backupDir = null;
            lastBackupText = "";
            updateBackupButton();
            toast("Backup folder needs permission again. Click \"Allow backup folder\".");
        } else {
            toast("Backup to folder failed. Check the folder and try again.");
        }
    } finally {
        backupRunning = false;

        if (backupAgain) {
            backupAgain = false;
            scheduleBackup();
        }
    }
}

function scheduleBackup() {
    if (!backupDir) return;

    clearTimeout(backupTimer);
    backupTimer = setTimeout(runBackup, 4000);
}

async function initBackupFolder() {
    if (!backupBtn) return;

    if (!("showDirectoryPicker" in window)) {
        backupBtn.hidden = true;
        return;
    }

    try {
        const saved = await idbGet("backupDir");

        if (saved) {
            const permission = await saved.queryPermission({ mode: "readwrite" });

            if (permission === "granted") backupDir = saved;
            else pendingBackupDir = saved;
        }
    } catch (error) {
        console.warn("Could not restore backup folder:", error);
    }

    updateBackupButton();
    scheduleBackup();
}

backupBtn?.addEventListener("click", async () => {
    try {
        if (pendingBackupDir) {
            const permission = await pendingBackupDir.requestPermission({ mode: "readwrite" });

            if (permission === "granted") {
                backupDir = pendingBackupDir;
                pendingBackupDir = null;
                updateBackupButton();
                toast("Backup folder is on.");
                runBackup();
                return;
            }
        }

        const dir = await window.showDirectoryPicker({ mode: "readwrite" });

        await idbSet("backupDir", dir);
        backupDir = dir;
        pendingBackupDir = null;
        updateBackupButton();

        toast("Backup folder set. Saving your data and photos…");
        runBackup();
    } catch (error) {
        if (error.name !== "AbortError") toast("Could not set the backup folder.");
    }
});

// ========================================
// CLOUD SYNC (LIVE)
// ========================================

function readLegacyData() {
    try {
        const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
        if (!raw) return null;

        const data = normalizeState(JSON.parse(raw));

        return (data.items.length || data.purchases.length || data.sales.length) ? data : null;
    } catch {
        return null;
    }
}

async function startCloudSync(user) {
    stopCloudSync();

    currentUser = user;
    cloudReady = false;
    setConnectionStatus("Connecting...", false);

    const ref = userDocRef(user.uid);

    try {
        const snap = await getDoc(ref);

        if (!snap.exists()) {
            // Aluth account ekak. Palaweni phone/browser data thiyenawanam eka import karanawa.
            const legacy = readLegacyData();
            state = legacy || emptyState();

            await setDoc(ref, {
                ...JSON.parse(JSON.stringify(normalizeState(state))),
                updatedAt: serverTimestamp()
            });

            if (legacy) toast("Old local data imported to your cloud account.");
        } else {
            state = normalizeState(snap.data());
        }
    } catch (error) {
        console.error("Initial load failed:", error);
        setConnectionStatus("Offline", false);
        toast("Could not load cloud data. Check your internet and Firebase rules.");
        return;
    }

    cloudReady = true;
    renderAll();
    setConnectionStatus("Live sync on", true);
    scheduleBackup();

    cloudUnsubscribe = onSnapshot(ref, snapshot => {
        // Apiwa karapu write walin enna snapshot eka ignore karanawa
        if (snapshot.metadata.hasPendingWrites) return;
        if (!snapshot.exists()) return;

        applyingRemoteSnapshot = true;

        try {
            state = normalizeState(snapshot.data());
            renderAll();
        } finally {
            applyingRemoteSnapshot = false;
        }

        setConnectionStatus("Live sync on", true);
        scheduleBackup();
    }, error => {
        console.error("Live sync error:", error);
        setConnectionStatus("Sync error", false);
    });
}

function stopCloudSync() {
    if (cloudUnsubscribe) {
        cloudUnsubscribe();
        cloudUnsubscribe = null;
    }

    cloudReady = false;
}

// ========================================
// LOGIN / LOGOUT
// ========================================

const authScreen = document.getElementById("auth-screen");
const authForm = document.getElementById("auth-form");
const authTitle = document.getElementById("auth-title");
const authDescription = document.getElementById("auth-description");
const authSubmit = document.getElementById("auth-submit");
const authToggle = document.getElementById("auth-toggle");
const authMessage = document.getElementById("auth-message");

let signupMode = false;

function setAuthMode(isSignup) {
    signupMode = isSignup;

    authTitle.textContent = isSignup ? "Create your RIORA account" : "Sign in to RIORA";
    authDescription.textContent = isSignup
        ? "Create a private account to keep your business data safe in the cloud."
        : "Use your private account to access your business data from your phone and computer.";
    authSubmit.textContent = isSignup ? "Create account" : "Sign in";
    authToggle.textContent = isSignup
        ? "Already have an account? Sign in"
        : "New to RIORA? Create your account";

    document.getElementById("auth-password").autocomplete =
        isSignup ? "new-password" : "current-password";

    authMessage.textContent = "";
}

function showAuthMessage(message) {
    authMessage.textContent = message || "";
}

function friendlyAuthError(error) {
    const map = {
        "auth/invalid-credential": "Email or password is wrong.",
        "auth/invalid-email": "Please enter a valid email address.",
        "auth/user-not-found": "No account found for this email.",
        "auth/wrong-password": "Wrong password.",
        "auth/email-already-in-use": "This email is already registered. Please sign in.",
        "auth/weak-password": "Password must be at least 6 characters.",
        "auth/too-many-requests": "Too many attempts. Please try again later.",
        "auth/network-request-failed": "Network error. Check your internet."
    };

    return map[error.code] || "Sign in failed. Please try again.";
}

authToggle.addEventListener("click", () => setAuthMode(!signupMode));

authForm.addEventListener("submit", async e => {
    e.preventDefault();
    showAuthMessage("");

    const email = document.getElementById("auth-email").value.trim();
    const password = document.getElementById("auth-password").value;

    authSubmit.disabled = true;

    try {
        if (signupMode) {
            await createUserWithEmailAndPassword(auth, email, password);
        } else {
            await signInWithEmailAndPassword(auth, email, password);
        }

        authForm.reset();
    } catch (error) {
        showAuthMessage(friendlyAuthError(error));
    } finally {
        authSubmit.disabled = false;
    }
});

document.getElementById("logout-btn").addEventListener("click", async () => {
    try {
        await signOut(auth);
    } catch (error) {
        toast("Could not log out. Try again.");
    }
});

onAuthStateChanged(auth, user => {
    const cloudUser = document.getElementById("cloud-user");

    if (user) {
        authScreen.classList.add("hidden");
        if (cloudUser) cloudUser.textContent = user.email || "";
        startCloudSync(user);
    } else {
        stopCloudSync();
        currentUser = null;
        state = emptyState();
        renderAll();
        authScreen.classList.remove("hidden");
        if (cloudUser) cloudUser.textContent = "";
        setConnectionStatus("Logged out", false);
    }
});

// ========================================
// EXPORT / IMPORT BACKUP
// ========================================

document.getElementById("export-btn").addEventListener("click", async () => {
    const button = document.getElementById("export-btn");
    button.disabled = true;

    try {
        toast("Preparing backup with bill photos…");

        const photos = {};

        for (const id of state.bills.flatMap(b => b.photoIds || [])) {
            try {
                photos[id] = await getPhotoData(id);
            } catch (error) {
                console.warn("Photo missing from backup:", id, error);
            }
        }

        const data = JSON.stringify({
            exportedAt: new Date().toISOString(),
            ...normalizeState(state),
            photos
        });

        const blob = new Blob([data], { type: "application/json" });
        const url = URL.createObjectURL(blob);

        const link = document.createElement("a");
        link.href = url;
        link.download = `riora-backup-${today()}.json`;
        document.body.appendChild(link);
        link.click();
        link.remove();

        URL.revokeObjectURL(url);
        toast("Backup downloaded (with bill photos).");
    } catch (error) {
        console.error(error);
        toast("Could not create the backup.");
    } finally {
        button.disabled = false;
    }
});

document.getElementById("import-file").addEventListener("change", async e => {
    const file = e.target.files[0];
    e.target.value = "";

    if (!file) return;

    try {
        const raw = JSON.parse(await file.text());
        const imported = normalizeState(raw);
        const importedPhotos = raw && typeof raw.photos === "object" && raw.photos ? raw.photos : {};

        if (!imported.items.length && !imported.purchases.length && !imported.sales.length && !imported.bills.length) {
            toast("That backup file is empty or invalid.");
            return;
        }

        if (!confirm("Importing will replace ALL current data with the backup. Continue?")) {
            return;
        }

        const photoEntries = Object.entries(importedPhotos);

        if (photoEntries.length) {
            toast("Restoring bill photos…");

            for (const [id, data] of photoEntries) {
                await setDoc(photoRef(id), { data, createdAt: serverTimestamp() });
                photoCache.set(id, data);
            }
        }

        state = imported;
        saveState();
        renderAll();

        toast("Backup imported successfully.");
    } catch (error) {
        toast("Could not read that backup file.");
    }
});

// ========================================
// START
// ========================================

setDefaultDates();
showPage("dashboard");
renderAll();
initBackupFolder();

// ========================================
// DASHBOARD DETAILS (card ekak touch karama)
// ========================================
function openDetail(kind) {
    const reinvested = state.purchases.filter(p => !isOpeningStock(p)).reduce((s, p) => s + Number(p.total || 0), 0);
    const views = {
        cash: ["Cash in hand", ["Detail", "Amount"], [
            ["Total sales", money(totalSales())],
            ["Delivery costs", "- " + money(totalDelivery())],
            ["Stock bought with business money", "- " + money(reinvested)],
            ["<strong>Cash in hand</strong>", "<strong>" + money(totalSales() - totalDelivery() - reinvested) + "</strong>"]]],
        profit: ["Gross profit", ["Detail", "Amount"], [
            ["Total sales", money(totalSales())],
            ["Cost of items sold", "- " + money(totalCOGS())],
            ["Delivery costs", "- " + money(totalDelivery())],
            ["<strong>Gross profit</strong>", "<strong>" + money(totalProfit()) + "</strong>"]]],
        sales: ["Total sales", ["Date", "Item", "Qty", "Total"],
            state.sales.map(s => [formatDate(s.date), escapeHTML(s.itemName), s.qty, money(s.total)])],
        stock: ["Stock units", ["Item", "Qty"],
            state.items.map(i => [escapeHTML(i.name), itemStock(i)])]
    };
    const [title, head, rows] = views[kind];
    document.getElementById("detail-title").textContent = title;
    document.getElementById("detail-body").innerHTML = rows.length ? table(head, rows) : '<div class="empty">Nothing recorded yet.</div>';
    document.getElementById("detail-modal").classList.add("show");
}

const closeDetail = () => document.getElementById("detail-modal").classList.remove("show");
document.querySelectorAll("[data-detail]").forEach(card => {
    card.addEventListener("click", () => openDetail(card.dataset.detail));
    card.addEventListener("keydown", e => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openDetail(card.dataset.detail); }
    });
});
document.getElementById("close-detail").addEventListener("click", closeDetail);
document.getElementById("detail-modal").addEventListener("click", e => { if (e.target.id === "detail-modal") closeDetail(); });
document.addEventListener("keydown", e => { if (e.key === "Escape") closeDetail(); });

})();

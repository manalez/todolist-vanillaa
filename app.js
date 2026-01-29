// ============================================
// 1. INITIALISATION IndexedDB
// ============================================

const DB_NAME = 'todo-pwa-db';
const DB_VERSION = 1;
const STORE_NAME = 'todos';
const SYNC_STORE_NAME = 'pendingSync';

let db = null;

async function initDB() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);

        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
            db = request.result;
            resolve(db);
        };

        request.onupgradeneeded = (event) => {
            const database = event.target.result;

            // Store pour les tâches
            if (!database.objectStoreNames.contains(STORE_NAME)) {
                const store = database.createObjectStore(STORE_NAME, { keyPath: 'id', autoIncrement: true });
                store.createIndex('completed', 'completed', { unique: false });
                store.createIndex('createdAt', 'createdAt', { unique: false });
            }

            // Store pour les synchronisations en attente
            if (!database.objectStoreNames.contains(SYNC_STORE_NAME)) {
                database.createObjectStore(SYNC_STORE_NAME, { keyPath: 'id', autoIncrement: true });
            }
        };
    });
}

// ============================================
// 2. GESTION DES TÂCHES (CRUD)
// ============================================

async function addTodo(text) {
    if (!text.trim()) return null;

    const todo = {
        text: text.trim(),
        completed: false,
        createdAt: Date.now(),
        updatedAt: Date.now()
    };

    const transaction = db.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    
    return new Promise((resolve, reject) => {
        const request = store.add(todo);
        request.onsuccess = () => {
            todo.id = request.result;
            resolve(todo);
        };
        request.onerror = () => reject(request.error);
    });
}

async function getAllTodos() {
    const transaction = db.transaction(STORE_NAME, 'readonly');
    const store = transaction.objectStore(STORE_NAME);

    return new Promise((resolve, reject) => {
        const request = store.getAll();
        request.onsuccess = () => resolve(request.result.sort((a, b) => b.createdAt - a.createdAt));
        request.onerror = () => reject(request.error);
    });
}

async function toggleTodo(id) {
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);

    return new Promise((resolve, reject) => {
        const getRequest = store.get(id);
        getRequest.onsuccess = () => {
            const todo = getRequest.result;
            if (todo) {
                todo.completed = !todo.completed;
                todo.updatedAt = Date.now();
                const updateRequest = store.put(todo);
                updateRequest.onsuccess = () => resolve(todo);
                updateRequest.onerror = () => reject(updateRequest.error);
            }
        };
        getRequest.onerror = () => reject(getRequest.error);
    });
}

async function deleteTodo(id) {
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);

    return new Promise((resolve, reject) => {
        const request = store.delete(id);
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
    });
}

async function deleteCompletedTodos() {
    const todos = await getAllTodos();
    const completedIds = todos.filter(t => t.completed).map(t => t.id);

    for (const id of completedIds) {
        await deleteTodo(id);
    }
}

// ============================================
// 3. GESTION DE L'INTERFACE
// ============================================

const todoForm = document.getElementById('todo-form');
const todoInput = document.getElementById('todo-input');
const todoList = document.getElementById('todo-list');
const emptyState = document.getElementById('empty-state');
const statsDiv = document.querySelector('.stats');
const todoCount = document.getElementById('todo-count');
const completedCount = document.getElementById('completed-count');
const btnClearCompleted = document.getElementById('btn-clear-completed');
const connectionStatus = document.getElementById('connection-status');

// Charger les tâches au démarrage
async function loadTodos() {
    const todos = await getAllTodos();
    renderTodos(todos);
    updateStats();
}

function renderTodos(todos) {
    todoList.innerHTML = '';

    if (todos.length === 0) {
        emptyState.style.display = 'flex';
        todoList.style.display = 'none';
        statsDiv.style.display = 'none';
        btnClearCompleted.style.display = 'none';
    } else {
        emptyState.style.display = 'none';
        todoList.style.display = 'flex';
        statsDiv.style.display = 'flex';

        todos.forEach(todo => {
            const todoElement = createTodoElement(todo);
            todoList.appendChild(todoElement);
        });

        const hasCompleted = todos.some(t => t.completed);
        btnClearCompleted.style.display = hasCompleted ? 'block' : 'none';
    }
}

function createTodoElement(todo) {
    const div = document.createElement('div');
    div.className = `todo-item ${todo.completed ? 'completed' : ''}`;
    div.dataset.id = todo.id;

    div.innerHTML = `
        <input 
            type="checkbox" 
            class="todo-checkbox" 
            ${todo.completed ? 'checked' : ''}
        >
        <span class="todo-text">${escapeHtml(todo.text)}</span>
        <div class="todo-actions">
            <button class="btn-delete">🗑️</button>
        </div>
    `;

    // Événements
    const checkbox = div.querySelector('.todo-checkbox');
    const deleteBtn = div.querySelector('.btn-delete');

    checkbox.addEventListener('change', async () => {
        await toggleTodo(todo.id);
        await loadTodos();
        showToast(`✅ Tâche ${todo.completed ? 'marquée comme en cours' : 'complétée'}`);
    });

    deleteBtn.addEventListener('click', async () => {
        await deleteTodo(todo.id);
        div.style.animation = 'slideOut 0.3s ease forwards';
        setTimeout(async () => {
            await loadTodos();
            showToast('🗑️ Tâche supprimée');
        }, 300);
    });

    return div;
}

async function updateStats() {
    const todos = await getAllTodos();
    const completed = todos.filter(t => t.completed).length;
    const total = todos.length;

    todoCount.textContent = `${total} tâche${total > 1 ? 's' : ''}`;
    completedCount.textContent = `${completed} complétée${completed > 1 ? 's' : ''}`;
}

function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

// ============================================
// 4. GESTION DU FORMULAIRE
// ============================================

todoForm.addEventListener('submit', async (e) => {
    e.preventDefault();

    const text = todoInput.value;
    if (!text.trim()) return;

    todoInput.disabled = true;

    try {
        await addTodo(text);
        todoInput.value = '';
        await loadTodos();
        showToast('✅ Tâche ajoutée');

        // Enregistrer pour sync si offline
        if (!navigator.onLine) {
            await savePendingAction('add', { text });
        }
    } catch (error) {
        console.error('Erreur:', error);
        showToast('❌ Erreur lors de l\'ajout');
    } finally {
        todoInput.disabled = false;
        todoInput.focus();
    }
});

btnClearCompleted.addEventListener('click', async () => {
    if (confirm('Supprimer toutes les tâches complétées?')) {
        await deleteCompletedTodos();
        await loadTodos();
        showToast('🗑️ Tâches supprimées');
    }
});

// ============================================
// 5. GESTION DE LA CONNEXION
// ============================================

function updateConnectionStatus() {
    if (navigator.onLine) {
        connectionStatus.textContent = '🌐 Online';
        connectionStatus.className = 'status online';
        document.body.classList.remove('offline');
    } else {
        connectionStatus.textContent = '📴 Offline';
        connectionStatus.className = 'status offline';
        document.body.classList.add('offline');
    }
}

window.addEventListener('online', async () => {
    updateConnectionStatus();
    showToast('🌐 Connexion rétablie');
    await syncPendingActions();
});

window.addEventListener('offline', () => {
    updateConnectionStatus();
    showToast('📴 Mode hors ligne');
});

// ============================================
// 6. BACKGROUND SYNC (avec fallback)
// ============================================

async function savePendingAction(type, data) {
    const transaction = db.transaction(SYNC_STORE_NAME, 'readwrite');
    const store = transaction.objectStore(SYNC_STORE_NAME);

    return new Promise((resolve) => {
        const action = {
            type,
            data,
            timestamp: Date.now()
        };
        store.add(action);
        resolve();
    });
}

async function getPendingActions() {
    const transaction = db.transaction(SYNC_STORE_NAME, 'readonly');
    const store = transaction.objectStore(SYNC_STORE_NAME);

    return new Promise((resolve, reject) => {
        const request = store.getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

async function clearPendingActions() {
    const transaction = db.transaction(SYNC_STORE_NAME, 'readwrite');
    const store = transaction.objectStore(SYNC_STORE_NAME);

    return new Promise((resolve) => {
        store.clear();
        resolve();
    });
}

async function syncPendingActions() {
    if (!navigator.onLine) return;

    const pending = await getPendingActions();
    if (pending.length === 0) return;

    try {
        // Ici tu pourrais envoyer les données à ton serveur
        // await fetch('/api/sync', { method: 'POST', body: JSON.stringify(pending) });
        
        console.log('Synchronisation:', pending);
        showToast(`🔄 ${pending.length} action(s) synchronisée(s)`);
        await clearPendingActions();
    } catch (error) {
        console.error('Erreur sync:', error);
        showToast('❌ Erreur de synchronisation');
    }
}

// Utiliser Background Sync API si disponible
async function registerBackgroundSync() {
    if ('serviceWorker' in navigator && 'SyncManager' in window) {
        try {
            const registration = await navigator.serviceWorker.ready;
            await registration.sync.register('sync-todos');
            console.log('Background Sync enregistré');
        } catch (error) {
            console.log('Background Sync non supporté:', error);
        }
    }
}

// ============================================
// 7. SERVICE WORKER
// ============================================

async function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) {
        console.log('Service Worker non supporté');
        return;
    }

    try {
        const registration = await navigator.serviceWorker.register('sw.js');
        console.log('Service Worker enregistré:', registration);

        // Détecter les mises à jour
        registration.addEventListener('updatefound', () => {
            const newWorker = registration.installing;
            newWorker.addEventListener('statechange', () => {
                if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
                    showUpdateBanner();
                }
            });
        });

        // Écouter les messages du SW
        navigator.serviceWorker.addEventListener('message', (event) => {
            if (event.data.type === 'SYNC_COMPLETE') {
                syncPendingActions();
            }
        });

        // Mettre à jour les paramètres de contrôle
        navigator.serviceWorker.addEventListener('controllerchange', () => {
            console.log('Nouveau Service Worker actif');
        });

        await registerBackgroundSync();
    } catch (error) {
        console.error('Erreur SW:', error);
    }
}

function showUpdateBanner() {
    const banner = document.getElementById('update-banner');
    const btnUpdate = document.getElementById('btn-update');
    banner.style.display = 'block';

    btnUpdate.addEventListener('click', () => {
        navigator.serviceWorker.controller.postMessage({ type: 'SKIP_WAITING' });
        window.location.reload();
    });
}

// ============================================
// 8. INSTALLATION APP
// ============================================

let deferredPrompt = null;

window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    document.getElementById('btn-install').style.display = 'block';
});

document.getElementById('btn-install').addEventListener('click', async () => {
    if (!deferredPrompt) return;

    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    console.log('Installation:', outcome);
    deferredPrompt = null;
    document.getElementById('btn-install').style.display = 'none';
});

window.addEventListener('appinstalled', () => {
    console.log('PWA installée');
    showToast('✅ App installée avec succès');
});

// ============================================
// 9. UTILITAIRES
// ============================================

function showToast(message) {
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = message;
    document.body.appendChild(toast);

    setTimeout(() => {
        toast.style.animation = 'slideOut 0.3s ease forwards';
        setTimeout(() => toast.remove(), 300);
    }, 3000);
}

// ============================================
// 10. INITIALISATION
// ============================================

async function init() {
    try {
        await initDB();
        console.log('Base de données initialisée');
        
        await loadTodos();
        console.log('Tâches chargées');
        
        updateConnectionStatus();
        await registerServiceWorker();
        
        console.log('Application prête');
    } catch (error) {
        console.error('Erreur initialisation:', error);
        showToast('❌ Erreur lors du chargement');
    }
}

// Démarrer l'app quand le DOM est prêt
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
} else {
    init();
}
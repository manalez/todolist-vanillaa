// ============================================
// SERVICE WORKER - sw.js
// Gère le cache, offline, sync et les mises à jour
// ============================================

const CACHE_NAME = 'todo-pwa-v1';
const ASSETS_TO_CACHE = [
    '/',
    '/index.html',
    '/style.css',
    '/app.js',
    '/manifest.json'
];

// ============================================
// 1. INSTALLATION - Mettre en cache les assets
// ============================================

self.addEventListener('install', (event) => {
    console.log('[SW] Installation...');
    
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then((cache) => {
                console.log('[SW] Mise en cache des assets');
                return cache.addAll(ASSETS_TO_CACHE);
            })
            .then(() => {
                console.log('[SW] Assets en cache, prêt à contrôler');
                // Prendre le contrôle immédiatement
                return self.skipWaiting();
            })
    );
});

// ============================================
// 2. ACTIVATION - Nettoyer les anciens caches
// ============================================

self.addEventListener('activate', (event) => {
    console.log('[SW] Activation...');
    
    event.waitUntil(
        caches.keys().then((cacheNames) => {
            return Promise.all(
                cacheNames
                    .filter((name) => name !== CACHE_NAME)
                    .map((name) => {
                        console.log('[SW] Suppression ancien cache:', name);
                        return caches.delete(name);
                    })
            );
        }).then(() => {
            console.log('[SW] Nettoyage terminé');
            // Contrôler toutes les pages ouvertes
            return self.clients.claim();
        })
    );
});

// ============================================
// 3. FETCH - Stratégie Cache First + Network
// ============================================

self.addEventListener('fetch', (event) => {
    const { request } = event;
    const url = new URL(request.url);

    // Ignorer les requêtes non-GET
    if (request.method !== 'GET') {
        return;
    }

    // Ignorer les requêtes externes sauf pour les APIs météo, etc.
    // if (!url.origin.includes(location.origin)) {
    //     return;
    // }

    // STRATÉGIE 1: Cache First pour les assets statiques
    if (request.destination === 'style' || 
        request.destination === 'script' || 
        request.destination === 'image' ||
        url.pathname === '/' ||
        url.pathname === '/index.html') {
        
        event.respondWith(
            caches.match(request)
                .then((cached) => {
                    if (cached) {
                        console.log('[SW] Réponse du cache:', request.url);
                        return cached;
                    }
                    
                    return fetch(request)
                        .then((response) => {
                            // Vérifier si la réponse est valide
                            if (!response || response.status !== 200 || response.type === 'error') {
                                return response;
                            }

                            // Cloner et mettre en cache
                            const responseToCache = response.clone();
                            caches.open(CACHE_NAME)
                                .then((cache) => {
                                    cache.put(request, responseToCache);
                                });

                            return response;
                        })
                        .catch(() => {
                            console.log('[SW] Offline - pas de cache pour:', request.url);
                            // Optionnel: retourner une page offline
                            return new Response('Offline - ressource non disponible', {
                                status: 503,
                                statusText: 'Service Unavailable'
                            });
                        });
                })
        );
    } else {
        // STRATÉGIE 2: Network First pour les autres requêtes (API)
        event.respondWith(
            fetch(request)
                .then((response) => {
                    // Cloner et mettre en cache
                    const responseToCache = response.clone();
                    caches.open(CACHE_NAME)
                        .then((cache) => {
                            cache.put(request, responseToCache);
                        });
                    return response;
                })
                .catch(() => {
                    // Fallback au cache
                    return caches.match(request)
                        .then((cached) => {
                            if (cached) {
                                console.log('[SW] Fallback cache:', request.url);
                                return cached;
                            }
                            // Pas de cache disponible
                            return new Response('Offline', { status: 503 });
                        });
                })
        );
    }
});

// ============================================
// 4. MESSAGES - Communication avec l'app
// ============================================

self.addEventListener('message', (event) => {
    console.log('[SW] Message reçu:', event.data);

    if (event.data && event.data.type === 'SKIP_WAITING') {
        console.log('[SW] Skip waiting - prise de contrôle');
        self.skipWaiting();
    }

    if (event.data && event.data.type === 'SYNC_TODOS') {
        console.log('[SW] Sync demandé');
        event.waitUntil(
            syncTodos().then(() => {
                // Notifier le client que la sync est terminée
                event.ports[0].postMessage({
                    type: 'SYNC_COMPLETE',
                    success: true
                });
            })
        );
    }
});

// ============================================
// 5. BACKGROUND SYNC (optionnel)
// ============================================

self.addEventListener('sync', (event) => {
    console.log('[SW] Sync tag:', event.tag);

    if (event.tag === 'sync-todos') {
        event.waitUntil(syncTodos());
    }
});

async function syncTodos() {
    console.log('[SW] Synchronisation en cours...');
    
    try {
        // Ouvrir la BD
        const db = await openDB();
        const pending = await getPendingSync(db);

        if (pending.length === 0) {
            console.log('[SW] Rien à synchroniser');
            return;
        }

        // Envoyer les données au serveur
        const response = await fetch('/api/sync', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(pending)
        });

        if (response.ok) {
            console.log('[SW] Sync réussie');
            await clearPendingSync(db);

            // Notifier les clients
            const clients = await self.clients.matchAll();
            clients.forEach((client) => {
                client.postMessage({
                    type: 'SYNC_COMPLETE',
                    success: true
                });
            });
        }
    } catch (error) {
        console.error('[SW] Erreur sync:', error);
        throw error; // Relancer pour que le navigateur réessaie
    }
}

// ============================================
// 6. UTILITAIRES IndexedDB
// ============================================

function openDB() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open('todo-pwa-db', 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

function getPendingSync(db) {
    return new Promise((resolve, reject) => {
        const transaction = db.transaction('pendingSync', 'readonly');
        const store = transaction.objectStore('pendingSync');
        const request = store.getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

function clearPendingSync(db) {
    return new Promise((resolve, reject) => {
        const transaction = db.transaction('pendingSync', 'readwrite');
        const store = transaction.objectStore('pendingSync');
        const request = store.clear();
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
    });
}

// ============================================
// LOGS
// ============================================

console.log('[SW] Service Worker chargé');
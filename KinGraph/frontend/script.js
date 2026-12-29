/**
 * KinGraph — Frontend Interactive Engine
 * Integrates directly with the C Backend API via fetch()
 * Manual SVG layout, pan/zoom, graph traversal highlighting, and real-time DSA telemetry.
 */

const API_BASE = window.location.origin;

// State management
const state = {
    activeTab: 'home',
    people: [],
    parentChildEdges: [],
    spouseEdges: [],
    clusters: [],
    activeClusterId: 'all',
    selectedPersonId: null,
    highlightMode: null, // 'ancestors' | 'descendants' | null
    highlightedNodeIds: new Set(),
    highlightedEdgeKeys: new Set(),
    zoom: 1,
    panX: 0,
    panY: 0,
    isPanning: false,
    startX: 0,
    startY: 0,
    nodePositions: new Map(),
    cameraAnimFrame: null,
    pendingFitTimer: null
};

// ================= INITIALIZATION =================
function initTheme() {
    let saved = 'light';
    try { saved = localStorage.getItem('kingraph-theme') || 'light'; } catch (_) {}
    document.documentElement.dataset.theme = saved;
}

function toggleTheme() {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('kingraph-theme', next); } catch (_) {}
    renderHeroPreview();
    if (typeof vizRenderStep === 'function' && state.activeTab === 'visualizer') {
        vizRenderStep();
    }
}

document.addEventListener('DOMContentLoaded', () => {
    initTheme();
    initTabs();
    initSvgControls();
    initAddMemberValidation();
    initConnectValidation();
    if (typeof initVisualizer === 'function') {
        try { initVisualizer(); } catch (err) { console.warn('Visualizer init skipped:', err); }
    }
    loadAllData();
    setTimeout(updateNavMorphPill, 60);
    window.addEventListener('resize', updateNavMorphPill);
});

function updateNavMorphPill() {
    const pill = document.getElementById('navMorphPill');
    const activeBtn = document.querySelector('.nav-btn.active');
    if (!pill || !activeBtn) return;
    pill.style.left = `${activeBtn.offsetLeft}px`;
    pill.style.width = `${activeBtn.offsetWidth}px`;
}

function initTabs() {
    const navButtons = document.querySelectorAll('.nav-btn');
    navButtons.forEach(btn => {
        btn.addEventListener('click', () => {
            const tabName = btn.dataset.tab;
            switchTab(tabName);
        });
    });
}

function switchTab(tabName) {
    state.activeTab = tabName;
    document.querySelectorAll('.nav-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
    document.querySelectorAll('.tab-pane').forEach(pane => {
        pane.classList.toggle('active', pane.id === `tab-${tabName}`);
    });
    updateNavMorphPill();

    if (tabName !== 'visualizer' && typeof stopVizPlay === 'function') {
        stopVizPlay();
    }

    if (tabName === 'tree') {
        if (state.pendingFitTimer) clearTimeout(state.pendingFitTimer);
        state.pendingFitTimer = setTimeout(() => {
            state.pendingFitTimer = null;
            fitView();
        }, 50);
    } else if (tabName === 'dashboard') {
        fetchStats();
        fetchComponents();
    } else if (tabName === 'visualizer' && typeof vizRefreshOnShow === 'function') {
        vizRefreshOnShow();
    }
}

// ================= DATA FETCHING =================
async function loadAllData() {
    try {
        await Promise.all([
            fetchFamilyTree(),
            fetchStats(),
            fetchComponents()
        ]);
        updateServerStatus(true);
    } catch (err) {
        console.error('Failed to communicate with C backend:', err);
        updateServerStatus(false);
        showToast('Unable to reach KinGraph C server at ' + API_BASE, 'error');
    }
}

async function fetchComponents() {
    try {
        const res = await fetch(`${API_BASE}/api/components`);
        if (!res.ok) return;
        const data = await res.json();
        state.clusters = data.clusters || [];

        if (state.activeClusterId !== 'all' &&
            !state.clusters.some(c => String(c.cluster_id) === String(state.activeClusterId))) {
            state.activeClusterId = 'all';
        }

        renderClustersCard();
        populateClusterFilter();
        renderTreeSvg();
    } catch (e) {
        console.warn('Components fetch skipped:', e);
    }
}

function renderClustersCard() {
    const badge = document.getElementById('clusterCountBadge');
    const list = document.getElementById('clustersList');
    if (!badge || !list) return;

    const count = state.clusters.length;
    badge.innerText = `${count} Cluster${count === 1 ? '' : 's'}`;

    if (count === 0) {
        list.innerHTML = '<span class="text-muted">No families recorded yet. Add a member to start your first cluster.</span>';
        return;
    }

    list.innerHTML = state.clusters.map(c => {
        const isActive = String(state.activeClusterId) === String(c.cluster_id);
        return `
            <button type="button" class="cluster-chip${isActive ? ' active' : ''}" onclick="viewClusterInTree(${c.cluster_id})" title="Open Cluster ${c.cluster_id} in Tree Studio">
                <span class="cluster-chip-id">C${c.cluster_id}</span>
                <span>${escapeHtml(c.label)}</span>
                <span class="cluster-chip-count">${c.member_count}</span>
            </button>
        `;
    }).join('');
}

function populateClusterFilter() {
    const sel = document.getElementById('treeClusterFilter');
    if (!sel) return;

    const current = String(state.activeClusterId || 'all');
    let html = `<option value="all">All Clusters (${state.clusters.length})</option>`;
    state.clusters.forEach(c => {
        html += `<option value="${c.cluster_id}">Cluster ${c.cluster_id}: ${escapeHtml(c.label)} (${c.member_count})</option>`;
    });
    sel.innerHTML = html;
    sel.value = Array.from(sel.options).some(o => o.value === current) ? current : 'all';
    state.activeClusterId = sel.value;
}

function onClusterFilterChange(clusterId) {
    state.activeClusterId = clusterId || 'all';
    renderClustersCard();
    renderTreeSvg();
    fitView();
}

function viewClusterInTree(clusterId) {
    state.activeClusterId = String(clusterId);
    populateClusterFilter();
    renderClustersCard();
    switchTab('tree');
    renderTreeSvg();
}

function getFilteredTreeData() {
    if (state.activeClusterId === 'all' || !state.clusters.length) {
        return {
            people: state.people,
            parentChildEdges: state.parentChildEdges,
            spouseEdges: state.spouseEdges
        };
    }
    const cluster = state.clusters.find(c => String(c.cluster_id) === String(state.activeClusterId));
    if (!cluster) {
        return {
            people: state.people,
            parentChildEdges: state.parentChildEdges,
            spouseEdges: state.spouseEdges
        };
    }
    const memberSet = new Set(cluster.member_ids || []);
    return {
        people: state.people.filter(p => memberSet.has(p.id)),
        parentChildEdges: state.parentChildEdges.filter(e => memberSet.has(e.parent_id) && memberSet.has(e.child_id)),
        spouseEdges: state.spouseEdges.filter(e => memberSet.has(e.person_a) && memberSet.has(e.person_b))
    };
}

function updateServerStatus(online) {
    const el = document.getElementById('serverStatusIndicator');
    if (!el) return;
    if (online) {
        el.className = 'server-status';
        el.innerHTML = '<span class="status-dot"></span><span class="status-label">C Server: Online</span>';
    } else {
        el.className = 'server-status server-offline';
        el.innerHTML = '<span class="status-dot" style="background:#ef4444;box-shadow:0 0 8px #ef4444;"></span><span class="status-label" style="color:#ef4444;">C Server: Offline</span>';
    }
}

async function fetchFamilyTree() {
    const res = await fetch(`${API_BASE}/api/family`);
    if (!res.ok) throw new Error('API /api/family error');
    const data = await res.json();

    state.people = data.people || [];
    state.parentChildEdges = data.parent_child_edges || [];
    state.spouseEdges = data.spouse_edges || [];

    // Populate dropdowns, roster table, and render SVG tree
    populatePersonDropdowns();
    renderRosterTable();
    renderTreeSvg();
    renderHeroPreview();
    if (typeof vizOnLiveDataUpdated === 'function') {
        vizOnLiveDataUpdated();
    }
}

async function fetchStats() {
    try {
        const res = await fetch(`${API_BASE}/api/stats`);
        if (!res.ok) return;
        const data = await res.json();

        document.getElementById('statMembers').innerText = data.total_people || 0;
        document.getElementById('statGenerations').innerText = data.generations_count || 1;
        document.getElementById('statEdges').innerText = data.total_parent_child || 0;
        document.getElementById('statSpouses').innerText = data.total_spouses || 0;

        const heroCount = document.getElementById('heroNodeCount');
        if (heroCount) {
            heroCount.innerText = `${data.total_people} Vertices • ${(data.total_parent_child || 0) + (data.total_spouses || 0)} Edges`;
        }

        if (data.dsa_metrics) {
            document.getElementById('telCapacity').innerText = data.dsa_metrics.hash_table_capacity;
            document.getElementById('telSize').innerText = data.dsa_metrics.hash_table_size;
            document.getElementById('telCollisions').innerText = data.dsa_metrics.hash_collisions;
            document.getElementById('telMaxChain').innerText = data.dsa_metrics.hash_max_chain;
            document.getElementById('telLoadFactor').innerText = data.dsa_metrics.hash_load_factor.toFixed(3);
        }
    } catch (e) {
        console.warn('Stats fetch skipped:', e);
    }
}

// ================= SVG FAMILY TREE RENDERER =================
function renderTreeSvg() {
    const group = document.getElementById('treeGroup');
    if (!group) return;
    group.innerHTML = '';

    if (state.people.length === 0) {
        group.innerHTML = '<text x="100" y="100" fill="#94a3b8" font-size="16">No family data recorded. Click "+ Member" to create.</text>';
        return;
    }

    const filtered = getFilteredTreeData();
    const treePeople = filtered.people;
    const treePcEdges = filtered.parentChildEdges;
    const treeSpEdges = filtered.spouseEdges;

    if (treePeople.length === 0) {
        group.innerHTML = '<text x="100" y="100" fill="#94a3b8" font-size="16">No members in this cluster.</text>';
        return;
    }

    // Node layout constants
    const cardWidth = 180;
    const cardHeight = 85;
    const ySpacing = 160;
    const xSpacing = 220;

    // 1. Group people by generation
    const genMap = new Map();
    treePeople.forEach(p => {
        const gen = p.generation || 1;
        if (!genMap.has(gen)) genMap.set(gen, []);
        genMap.get(gen).push(p);
    });

    // 2. Compute (x, y) coordinates for each person
    const positions = new Map();
    const sortedGens = Array.from(genMap.keys()).sort((a, b) => a - b);

    // Group spouses side-by-side in each generation
    sortedGens.forEach((gen, gIdx) => {
        const list = genMap.get(gen);
        const y = 60 + gIdx * ySpacing;

        // Order spouses adjacent
        const ordered = [];
        const visitedInGen = new Set();

        list.forEach(p => {
            if (visitedInGen.has(p.id)) return;
            ordered.push(p);
            visitedInGen.add(p.id);

            // Find spouse in same generation
            const spEdge = treeSpEdges.find(s => 
                (s.person_a === p.id && list.some(x => x.id === s.person_b)) ||
                (s.person_b === p.id && list.some(x => x.id === s.person_a))
            );
            if (spEdge) {
                const spId = spEdge.person_a === p.id ? spEdge.person_b : spEdge.person_a;
                const spPerson = list.find(x => x.id === spId);
                if (spPerson && !visitedInGen.has(spId)) {
                    ordered.push(spPerson);
                    visitedInGen.add(spId);
                }
            }
        });

        const totalWidth = (ordered.length - 1) * xSpacing;
        const startX = Math.max(100, 500 - totalWidth / 2);

        ordered.forEach((p, idx) => {
            positions.set(p.id, {
                x: startX + idx * xSpacing,
                y: y
            });
        });
    });

    state.nodePositions = positions;

    // 3. Render Generation marker lines
    sortedGens.forEach((gen, gIdx) => {
        const y = 60 + gIdx * ySpacing;
        const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        text.setAttribute('x', '20');
        text.setAttribute('y', y + cardHeight / 2 + 5);
        text.setAttribute('class', 'gen-lane-label');
        text.textContent = `GEN ${gen}`;
        group.appendChild(text);
    });

    // 4. Render Parent-Child Edges (Bezier curves)
    treePcEdges.forEach(edge => {
        const pPos = positions.get(edge.parent_id);
        const cPos = positions.get(edge.child_id);
        if (!pPos || !cPos) return;

        const x1 = pPos.x + cardWidth / 2;
        const y1 = pPos.y + cardHeight;
        const x2 = cPos.x + cardWidth / 2;
        const y2 = cPos.y;

        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        const cy1 = y1 + 45;
        const cy2 = y2 - 45;
        path.setAttribute('d', `M ${x1} ${y1} C ${x1} ${cy1}, ${x2} ${cy2}, ${x2} ${y2}`);
        path.setAttribute('class', 'tree-edge edge-parent-child');
        path.setAttribute('marker-end', 'url(#arrowhead)');

        const edgeKey = `${edge.parent_id}->${edge.child_id}`;
        if (state.highlightedEdgeKeys.has(edgeKey)) {
            if (state.highlightMode === 'ancestors') {
                path.classList.add('highlight-ancestor');
                path.setAttribute('marker-end', 'url(#arrowhead-ancestor)');
            } else if (state.highlightMode === 'descendants') {
                path.classList.add('highlight-descendant');
                path.setAttribute('marker-end', 'url(#arrowhead-descendant)');
            }
        }
        group.appendChild(path);
    });

    // 5. Render Spouse Edges (Horizontal dashed line)
    treeSpEdges.forEach(edge => {
        const posA = positions.get(edge.person_a);
        const posB = positions.get(edge.person_b);
        if (!posA || !posB) return;

        const isALeft = posA.x < posB.x;
        const x1 = isALeft ? posA.x + cardWidth : posA.x;
        const y1 = posA.y + cardHeight / 2;
        const x2 = isALeft ? posB.x : posB.x + cardWidth;
        const y2 = posB.y + cardHeight / 2;

        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('d', `M ${x1} ${y1} L ${x2} ${y2}`);
        path.setAttribute('class', 'tree-edge edge-spouse');
        group.appendChild(path);
    });

    // 6. Render Person Node Cards
    treePeople.forEach(person => {
        const pos = positions.get(person.id);
        if (!pos) return;

        const isSelected = state.selectedPersonId === person.id;
        const isHighlighted = state.highlightedNodeIds.has(person.id);
        const hasHighlightActive = state.highlightedNodeIds.size > 0 || isSelected;
        const isDeceased = !person.is_living || person.death_year > 0;

        const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        g.setAttribute('transform', `translate(${pos.x}, ${pos.y})`);
        g.setAttribute('class', 'tree-node-card');
        g.dataset.id = person.id;

        if (isDeceased) {
            g.classList.add('deceased');
        }

        if (isSelected) {
            g.classList.add('selected');
        } else if (isHighlighted) {
            if (state.highlightMode === 'ancestors') g.classList.add('ancestor-highlight');
            if (state.highlightMode === 'descendants') g.classList.add('descendant-highlight');
        } else if (hasHighlightActive) {
            g.classList.add('dimmed');
        }

        // Card background
        const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        rect.setAttribute('width', cardWidth);
        rect.setAttribute('height', cardHeight);
        rect.setAttribute('class', 'node-rect');
        if (isDeceased) {
            rect.setAttribute('stroke-dasharray', '4, 3');
        }
        g.appendChild(rect);

        // Header strip
        const header = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        header.setAttribute('width', cardWidth);
        header.setAttribute('height', '26');
        header.setAttribute('class', 'node-header-bg');
        g.appendChild(header);

        // Left 3px generation accent bar
        const genBucket = (((person.generation || 1) - 1) % 4) + 1;
        const accentBar = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        accentBar.setAttribute('x', '1');
        accentBar.setAttribute('y', '1');
        accentBar.setAttribute('width', '3');
        accentBar.setAttribute('height', String(cardHeight - 2));
        accentBar.setAttribute('rx', '1.5');
        accentBar.setAttribute('class', `node-gen-accent-${genBucket}`);
        g.appendChild(accentBar);

        // ID badge
        const idText = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        idText.setAttribute('x', '10');
        idText.setAttribute('y', '17');
        idText.setAttribute('class', 'node-id-badge');
        idText.textContent = person.id;
        g.appendChild(idText);

        // Gen badge
        const genText = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        genText.setAttribute('x', cardWidth - 10);
        genText.setAttribute('y', '17');
        genText.setAttribute('text-anchor', 'end');
        genText.setAttribute('class', 'node-gen-badge');
        genText.textContent = `GEN ${person.generation || 1}`;
        g.appendChild(genText);

        // Name text
        const nameText = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        nameText.setAttribute('x', '12');
        nameText.setAttribute('y', '48');
        nameText.setAttribute('class', 'node-name');
        nameText.textContent = truncateString(person.name, 19);
        g.appendChild(nameText);

        // Subtext: Year & Living status
        const subText = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        subText.setAttribute('x', '12');
        subText.setAttribute('y', '68');
        subText.setAttribute('class', 'node-subtext');
        let yearLabel = person.birth_year ? `b. ${person.birth_year}` : '';
        if (person.death_year > 0) {
            yearLabel = `${person.birth_year || '?'} – ${person.death_year}`;
        } else if (person.is_living) {
            yearLabel += ' (Living)';
        }
        subText.textContent = yearLabel || (person.gender || 'Person');
        g.appendChild(subText);

        // Click handler to inspect
        g.addEventListener('click', (e) => {
            e.stopPropagation();
            selectPerson(person.id);
        });

        group.appendChild(g);
    });

    applyTransform();
}

function truncateString(str, max) {
    if (!str) return '';
    return str.length > max ? str.substring(0, max - 1) + '…' : str;
}

// ================= ZOOM, PAN & CAMERA GLIDE ENGINE =================
function cancelCameraGlide() {
    if (state.cameraAnimFrame !== null) {
        cancelAnimationFrame(state.cameraAnimFrame);
        state.cameraAnimFrame = null;
    }
}

function glideCameraTo(targetPanX, targetPanY, targetZoom, duration = 300) {
    cancelCameraGlide();

    const clampedZoom = Math.min(Math.max(targetZoom, 0.3), 2.5);
    const startPanX = state.panX;
    const startPanY = state.panY;
    const startZoom = state.zoom;

    if (
        Math.abs(targetPanX - startPanX) < 0.5 &&
        Math.abs(targetPanY - startPanY) < 0.5 &&
        Math.abs(clampedZoom - startZoom) < 0.002
    ) {
        state.panX = targetPanX;
        state.panY = targetPanY;
        state.zoom = clampedZoom;
        applyTransform();
        return;
    }

    const startTime = performance.now();
    function step(now) {
        const t = Math.min((now - startTime) / duration, 1);
        const ease = 1 - Math.pow(1 - t, 3); // cubic ease-out

        state.panX = startPanX + (targetPanX - startPanX) * ease;
        state.panY = startPanY + (targetPanY - startPanY) * ease;
        state.zoom = startZoom + (clampedZoom - startZoom) * ease;
        applyTransform();

        if (t < 1) {
            state.cameraAnimFrame = requestAnimationFrame(step);
        } else {
            state.panX = targetPanX;
            state.panY = targetPanY;
            state.zoom = clampedZoom;
            applyTransform();
            state.cameraAnimFrame = null;
        }
    }

    state.cameraAnimFrame = requestAnimationFrame(step);
}

function initSvgControls() {
    const viewport = document.getElementById('svgViewport');
    if (!viewport) return;

    viewport.addEventListener('mousedown', (e) => {
        if (e.target.closest('.tree-node-card')) return;
        cancelCameraGlide();
        state.isPanning = true;
        state.startX = e.clientX - state.panX;
        state.startY = e.clientY - state.panY;
    });

    window.addEventListener('mousemove', (e) => {
        if (!state.isPanning) return;
        state.panX = e.clientX - state.startX;
        state.panY = e.clientY - state.startY;
        applyTransform();
    });

    window.addEventListener('mouseup', () => {
        state.isPanning = false;
    });

    viewport.addEventListener('wheel', (e) => {
        e.preventDefault();
        cancelCameraGlide();
        const factor = e.deltaY < 0 ? 1.1 : 0.9;
        const newZoom = Math.min(Math.max(0.3, state.zoom * factor), 2.5);
        state.zoom = newZoom;
        applyTransform();
    }, { passive: false });
}

function applyTransform() {
    const group = document.getElementById('treeGroup');
    if (group) {
        group.setAttribute('transform', `translate(${state.panX}, ${state.panY}) scale(${state.zoom})`);
    }
}

function zoomIn() {
    cancelCameraGlide();
    state.zoom = Math.min(state.zoom * 1.2, 2.5);
    applyTransform();
}

function zoomOut() {
    cancelCameraGlide();
    state.zoom = Math.max(state.zoom / 1.2, 0.3);
    applyTransform();
}

function resetZoom() {
    glideCameraTo(40, 30, 1);
}

function fitView() {
    const viewport = document.getElementById('svgViewport');
    const group = document.getElementById('treeGroup');
    if (!viewport || !group) {
        glideCameraTo(40, 30, 1);
        return;
    }

    const vpRect = viewport.getBoundingClientRect();
    if (vpRect.width <= 0 || vpRect.height <= 0 || state.people.length === 0) {
        glideCameraTo(40, 30, 1);
        return;
    }

    const bbox = group.getBBox();
    if (bbox.width <= 0 || bbox.height <= 0) {
        glideCameraTo(40, 30, 1);
        return;
    }

    const pad = 40;
    const scaleX = (vpRect.width - pad * 2) / bbox.width;
    const scaleY = (vpRect.height - pad * 2) / bbox.height;
    const targetZoom = Math.min(Math.max(Math.min(scaleX, scaleY), 0.3), 1.35);
    const targetPanX = (vpRect.width - bbox.width * targetZoom) / 2 - bbox.x * targetZoom;
    const targetPanY = (vpRect.height - bbox.height * targetZoom) / 2 - bbox.y * targetZoom;

    glideCameraTo(targetPanX, targetPanY, targetZoom);
}

function focusOnPerson(personId) {
    const pos = state.nodePositions.get(personId);
    const viewport = document.getElementById('svgViewport');
    if (!pos || !viewport) return;

    const vpRect = viewport.getBoundingClientRect();
    if (vpRect.width <= 0 || vpRect.height <= 0) return;

    const cardWidth = 180;
    const cardHeight = 85;
    const targetZoom = Math.min(Math.max(state.zoom, 1), 1.35);
    const targetPanX = vpRect.width / 2 - (pos.x + cardWidth / 2) * targetZoom;
    const targetPanY = vpRect.height / 2 - (pos.y + cardHeight / 2) * targetZoom;

    glideCameraTo(targetPanX, targetPanY, targetZoom);
}

function exportTreeSvg() {
    const svg = document.getElementById('familyTreeSvg');
    const group = document.getElementById('treeGroup');
    if (!svg || !group || state.people.length === 0) {
        showToast('No family tree nodes available to export.', 'error');
        return;
    }

    const bbox = group.getBBox();
    if (bbox.width <= 0 || bbox.height <= 0) {
        showToast('Switch to Tree Studio once so the SVG layout can be measured.', 'error');
        return;
    }

    const pad = 36;
    const vx = Math.floor(bbox.x - pad);
    const vy = Math.floor(bbox.y - pad);
    const vw = Math.ceil(bbox.width + pad * 2);
    const vh = Math.ceil(bbox.height + pad * 2);

    const cs = getComputedStyle(document.documentElement);
    const v = (name, fallback) => cs.getPropertyValue(name).trim() || fallback;
    const isDark = document.documentElement.dataset.theme === 'dark';

    const bgPaper = v('--bg-paper', isDark ? '#1c1a17' : '#fdfbf7');
    const bgRecessed = v('--bg-recessed', isDark ? '#26231f' : '#e9e3d5');
    const textPrimary = v('--text-primary', isDark ? '#eae4d8' : '#171614');
    const textSecondary = v('--text-secondary', isDark ? '#b8b1a5' : '#4e4a44');
    const textMuted = v('--text-muted', isDark ? '#847d73' : '#7b756c');
    const terracotta = v('--terracotta', isDark ? '#e06346' : '#c84b31');
    const terracottaSoft = v('--terracotta-soft', isDark ? '#2e1d19' : '#f9e8e3');
    const cobalt = v('--cobalt', isDark ? '#6ba3d6' : '#245580');
    const cobaltSoft = v('--cobalt-soft', isDark ? '#192634' : '#e6eff6');
    const sage = v('--sage', isDark ? '#63b08b' : '#2a6f4e');
    const ochre = v('--ochre', isDark ? '#dfa542' : '#c2841b');

    const cardFill = isDark ? '#1c1a17' : '#fdfbf7';
    const cardStroke = isDark ? '#4c473f' : '#171614';
    const selectedFill = isDark ? '#2d251b' : '#fbf2de';
    const ancFill = isDark ? '#192634' : cobaltSoft;
    const descFill = isDark ? '#2e1d19' : terracottaSoft;
    const edgeColor = isDark ? '#787166' : '#5c5852';

    const clone = svg.cloneNode(true);
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('viewBox', `${vx} ${vy} ${vw} ${vh}`);
    clone.setAttribute('width', String(vw));
    clone.setAttribute('height', String(vh));

    const clonedGroup = clone.querySelector('#treeGroup');
    if (clonedGroup) clonedGroup.removeAttribute('transform');

    const arrowDefault = clone.querySelector('#arrowhead polygon');
    if (arrowDefault) arrowDefault.setAttribute('fill', edgeColor);
    const arrowAnc = clone.querySelector('#arrowhead-ancestor polygon');
    if (arrowAnc) arrowAnc.setAttribute('fill', cobalt);
    const arrowDesc = clone.querySelector('#arrowhead-descendant polygon');
    if (arrowDesc) arrowDesc.setAttribute('fill', terracotta);

    const defs = clone.querySelector('defs') || clone.insertBefore(document.createElementNS('http://www.w3.org/2000/svg', 'defs'), clone.firstChild);
    const styleEl = document.createElementNS('http://www.w3.org/2000/svg', 'style');
    styleEl.textContent = `
        .gen-lane-label { fill: ${textMuted}; font-size: 12px; font-weight: 700; font-family: "IBM Plex Mono", ui-monospace, monospace; }
        .tree-edge { fill: none; }
        .edge-parent-child { stroke: ${edgeColor}; stroke-width: 1.75; }
        .edge-spouse { stroke: ${ochre}; stroke-width: 2; stroke-dasharray: 5, 4; }
        .highlight-ancestor { stroke: ${cobalt}; stroke-width: 2.6; stroke-dasharray: 8, 5; }
        .highlight-descendant { stroke: ${terracotta}; stroke-width: 2.6; stroke-dasharray: 8, 5; }
        .tree-node-card .node-rect { fill: ${cardFill}; stroke: ${cardStroke}; stroke-width: 1.5; rx: 5; }
        .tree-node-card .node-header-bg { fill: ${bgRecessed}; rx: 4; }
        .tree-node-card.deceased .node-rect { stroke-dasharray: 4, 3; }
        .tree-node-card.selected .node-rect { fill: ${selectedFill}; stroke: ${terracotta}; stroke-width: 2.6; }
        .tree-node-card.selected .node-header-bg { fill: ${terracotta}; }
        .tree-node-card.selected .node-id-badge, .tree-node-card.selected .node-gen-badge { fill: #fdfbf7; }
        .tree-node-card.ancestor-highlight .node-rect { fill: ${ancFill}; stroke: ${cobalt}; stroke-width: 2.4; }
        .tree-node-card.descendant-highlight .node-rect { fill: ${descFill}; stroke: ${terracotta}; stroke-width: 2.4; }
        .tree-node-card.dimmed { opacity: 0.3; }
        .node-gen-accent-1 { fill: ${terracotta}; }
        .node-gen-accent-2 { fill: ${cobalt}; }
        .node-gen-accent-3 { fill: ${sage}; }
        .node-gen-accent-4 { fill: ${ochre}; }
        .node-id-badge, .node-gen-badge { font-family: "IBM Plex Mono", ui-monospace, monospace; font-size: 10px; font-weight: 600; fill: ${textSecondary}; }
        .node-name { font-family: "Space Grotesk", -apple-system, BlinkMacSystemFont, sans-serif; font-size: 13px; font-weight: 700; fill: ${textPrimary}; }
        .node-subtext { font-family: "IBM Plex Mono", ui-monospace, monospace; font-size: 10.5px; fill: ${textMuted}; }
    `;
    defs.appendChild(styleEl);

    const bgRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    bgRect.setAttribute('x', String(vx));
    bgRect.setAttribute('y', String(vy));
    bgRect.setAttribute('width', String(vw));
    bgRect.setAttribute('height', String(vh));
    bgRect.setAttribute('fill', bgPaper);
    if (clonedGroup) {
        clone.insertBefore(bgRect, clonedGroup);
    } else {
        clone.appendChild(bgRect);
    }

    const svgData = '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(clone);
    const blob = new Blob([svgData], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'kingraph-tree.svg';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('Exported kingraph-tree.svg', 'success');
}

// ================= PERSON INSPECTION =================
async function selectPerson(personId, options = {}) {
    if (options.focus && state.pendingFitTimer) {
        clearTimeout(state.pendingFitTimer);
        state.pendingFitTimer = null;
    }

    state.selectedPersonId = personId;

    // Enable toolbar buttons
    const btnAnc = document.getElementById('btnHlAncestors');
    const btnDesc = document.getElementById('btnHlDescendants');
    if (btnAnc) btnAnc.disabled = false;
    if (btnDesc) btnDesc.disabled = false;

    // Fetch full details
    try {
        const res = await fetch(`${API_BASE}/api/person?id=${encodeURIComponent(personId)}`);
        if (!res.ok) throw new Error('Person not found');
        const data = await res.json();
        const p = data.person;

        document.getElementById('inspectorEmpty').style.display = 'none';
        document.getElementById('inspectorContent').style.display = 'block';

        document.getElementById('inspAvatar').innerText = p.name ? p.name.charAt(0) : '?';
        document.getElementById('inspName').innerText = p.name;
        document.getElementById('inspId').innerText = p.id;
        document.getElementById('inspGen').innerText = `Gen ${p.generation || 1}`;
        document.getElementById('inspGender').innerText = p.gender || 'Unknown';
        document.getElementById('inspBio').innerText = p.bio || 'No biography or notes on record.';
        document.getElementById('inspBirth').innerText = p.birth_year ? p.birth_year : 'Unknown';
        document.getElementById('inspStatus').innerText = p.death_year > 0 ? `Deceased (${p.death_year})` : (p.is_living ? 'Living' : 'Unknown');

        // Parents list
        const pList = document.getElementById('inspParentsList');
        document.getElementById('inspParentCount').innerText = (data.parents || []).length;
        if (!data.parents || data.parents.length === 0) {
            pList.innerHTML = '<span class="text-muted">None recorded (Root Founder)</span>';
        } else {
            pList.innerHTML = data.parents.map(par => `
                <div class="pill-item" onclick="selectPerson('${escapeJsArg(par.id)}')">
                    <span>${escapeHtml(par.name || par.id)}</span>
                    <span class="badge badge-primary">${escapeHtml(par.id)}</span>
                    <button type="button" class="pill-unlink" title="Remove parent link" onclick="event.stopPropagation(); unlinkRelationship('parent_child', '${escapeJsArg(par.id)}', '${escapeJsArg(p.id)}')">&times;</button>
                </div>
            `).join('');
        }

        // Spouses list
        const sList = document.getElementById('inspSpouseList');
        document.getElementById('inspSpouseCount').innerText = (data.spouses || []).length;
        if (!data.spouses || data.spouses.length === 0) {
            sList.innerHTML = '<span class="text-muted">No spouse connected</span>';
        } else {
            sList.innerHTML = data.spouses.map(sp => `
                <div class="pill-item" onclick="selectPerson('${escapeJsArg(sp.id)}')">
                    <span>${escapeHtml(sp.name || sp.id)}</span>
                    <span class="badge badge-purple">${escapeHtml(sp.id)}</span>
                    <button type="button" class="pill-unlink" title="Remove spouse link" onclick="event.stopPropagation(); unlinkRelationship('spouse', '${escapeJsArg(p.id)}', '${escapeJsArg(sp.id)}')">&times;</button>
                </div>
            `).join('');
        }

        // Children list
        // Check `exportTreeSvg` empty check / `createUnknownParentPlaceholder` uses normalized IDs
    const cList = document.getElementById('inspChildrenList');
        document.getElementById('inspChildCount').innerText = (data.children || []).length;
        if (!data.children || data.children.length === 0) {
            cList.innerHTML = '<span class="text-muted">No descendants recorded</span>';
        } else {
            cList.innerHTML = data.children.map(ch => `
                <div class="pill-item" onclick="selectPerson('${escapeJsArg(ch.id)}')">
                    <span>${escapeHtml(ch.name || ch.id)}</span>
                    <span class="badge badge-success">${escapeHtml(ch.id)}</span>
                    <button type="button" class="pill-unlink" title="Remove child link" onclick="event.stopPropagation(); unlinkRelationship('parent_child', '${escapeJsArg(p.id)}', '${escapeJsArg(ch.id)}')">&times;</button>
                </div>
            `).join('');
        }

        renderTreeSvg();
        if (options.focus) {
            focusOnPerson(personId);
        }
    } catch (err) {
        showToast('Error loading person details: ' + err.message, 'error');
    }
}

function clearTreeSelection() {
    state.selectedPersonId = null;
    state.highlightMode = null;
    state.highlightedNodeIds.clear();
    state.highlightedEdgeKeys.clear();

    const btnAnc = document.getElementById('btnHlAncestors');
    const btnDesc = document.getElementById('btnHlDescendants');
    if (btnAnc) btnAnc.disabled = true;
    if (btnDesc) btnDesc.disabled = true;

    document.getElementById('inspectorEmpty').style.display = 'block';
    document.getElementById('inspectorContent').style.display = 'none';

    renderTreeSvg();
}

// ================= ANCESTOR & DESCENDANT TRACING =================
async function toggleHighlightAncestors() {
    if (!state.selectedPersonId) return;
    await inspectAncestorsDFS();
}

async function toggleHighlightDescendants() {
    if (!state.selectedPersonId) return;
    await inspectDescendantsBFS();
}

async function inspectAncestorsDFS() {
    if (!state.selectedPersonId) return;

    try {
        const res = await fetch(`${API_BASE}/api/ancestors?id=${encodeURIComponent(state.selectedPersonId)}`);
        if (!res.ok) throw new Error('Ancestors retrieval failed');
        const data = await res.json();

        state.highlightMode = 'ancestors';
        state.highlightedNodeIds.clear();
        state.highlightedEdgeKeys.clear();

        (data.ancestors || []).forEach(a => {
            state.highlightedNodeIds.add(a.id);
        });

        // Highlight connecting parent edges
        state.parentChildEdges.forEach(e => {
            if (state.highlightedNodeIds.has(e.parent_id) && 
               (state.highlightedNodeIds.has(e.child_id) || e.child_id === state.selectedPersonId)) {
                state.highlightedEdgeKeys.add(`${e.parent_id}->${e.child_id}`);
            }
        });

        renderTreeSvg();
        displayDsaTrace(data.algorithm_used, data.dsa_trace || []);
        showToast(`Traced ${data.ancestors.length} ancestors for ${data.target_name} using Iterative DFS`, 'success');
    } catch (err) {
        showToast('Error tracing ancestors: ' + err.message, 'error');
    }
}

async function inspectDescendantsBFS() {
    if (!state.selectedPersonId) return;

    try {
        const res = await fetch(`${API_BASE}/api/descendants?id=${encodeURIComponent(state.selectedPersonId)}`);
        if (!res.ok) throw new Error('Descendants retrieval failed');
        const data = await res.json();

        state.highlightMode = 'descendants';
        state.highlightedNodeIds.clear();
        state.highlightedEdgeKeys.clear();

        (data.descendants || []).forEach(d => {
            state.highlightedNodeIds.add(d.id);
        });

        // Highlight connecting child edges
        state.parentChildEdges.forEach(e => {
            if ((state.highlightedNodeIds.has(e.parent_id) || e.parent_id === state.selectedPersonId) && 
                state.highlightedNodeIds.has(e.child_id)) {
                state.highlightedEdgeKeys.add(`${e.parent_id}->${e.child_id}`);
            }
        });

        renderTreeSvg();
        displayDsaTrace(data.algorithm_used, data.dsa_trace || []);
        showToast(`Explored ${data.descendants.length} descendants for ${data.target_name} using Queue BFS`, 'success');
    } catch (err) {
        showToast('Error exploring descendants: ' + err.message, 'error');
    }
}

function displayDsaTrace(algoName, traceLines) {
    const nameEl = document.getElementById('traceAlgoName');
    const logBox = document.getElementById('dsaTraceLog');
    if (nameEl) nameEl.innerText = algoName || 'Manual C Traversal Trace';
    if (!logBox) return;

    if (!traceLines || traceLines.length === 0) {
        logBox.innerHTML = '<div class="log-line text-muted">// No traversal steps logged.</div>';
        return;
    }

    logBox.innerHTML = traceLines.map((line, idx) => 
        `<div class="log-line"><span style="color:#64748b;">[Step ${idx+1}]</span> ${escapeHtml(line)}</div>`
    ).join('');
}

// ================= KINSHIP EXPLORER =================
function populatePersonDropdowns() {
    const selects = [
        document.getElementById('selectPersonA'),
        document.getElementById('selectPersonB'),
        document.getElementById('newParent1'),
        document.getElementById('newParent2'),
        document.getElementById('newSpouse'),
        document.getElementById('connectPersonA'),
        document.getElementById('connectPersonA2'),
        document.getElementById('connectPersonB')
    ];

    selects.forEach(sel => {
        if (!sel) return;
        const currentVal = sel.value;
        const hasPlaceholder = sel.firstElementChild && sel.firstElementChild.value === '';
        const defaultOption = hasPlaceholder ? sel.firstElementChild.outerHTML : '';
        sel.innerHTML = defaultOption;

        state.people.forEach(p => {
            const opt = document.createElement('option');
            opt.value = p.id;
            const baseLabel = `${p.name} (${p.id}) [Gen ${p.generation || 1}]`;
            opt.dataset.baseLabel = baseLabel;
            opt.textContent = baseLabel;
            sel.appendChild(opt);
        });

        if (currentVal && Array.from(sel.options).some(o => o.value === currentVal)) {
            sel.value = currentVal;
        }
    });
}

function swapExplorerPeople() {
    const a = document.getElementById('selectPersonA');
    const b = document.getElementById('selectPersonB');
    if (a && b) {
        const temp = a.value;
        a.value = b.value;
        b.value = temp;
    }
}

function exploreWithSelected() {
    if (!state.selectedPersonId) return;
    switchTab('explorer');
    const a = document.getElementById('selectPersonA');
    if (a) a.value = state.selectedPersonId;
}

async function analyzeRelationship() {
    const aId = document.getElementById('selectPersonA').value;
    const bId = document.getElementById('selectPersonB').value;

    if (!aId || !bId) {
        showToast('Please select both Person A and Person B.', 'error');
        return;
    }

    try {
        const res = await fetch(`${API_BASE}/api/relationship?a=${encodeURIComponent(aId)}&b=${encodeURIComponent(bId)}`);
        if (!res.ok) throw new Error('Relationship analysis failed');
        const data = await res.json();

        const card = document.getElementById('explorerResultCard');
        card.style.display = 'block';

        document.getElementById('resRelationshipTitle').innerText = data.relationship || 'Unrelated';
        document.getElementById('resDegreeBadge').innerText = data.degree >= 0 
            ? `${data.degree} Degree${data.degree === 1 ? '' : 's'} of Kinship`
            : 'Unconnected Lineages';

        // Render timeline path
        const timeline = document.getElementById('resPathTimeline');
        if (!data.path || data.path.length === 0) {
            timeline.innerHTML = '<span class="text-muted">No connecting relationship path exists between these members.</span>';
        } else {
            timeline.innerHTML = data.path.map((step, idx) => {
                let edgeHtml = '';
                if (idx < data.path.length - 1) {
                    const nextStep = data.path[idx + 1];
                    let relName = nextStep.edge_type || 'connects to';
                    if (relName === 'parent_of') relName = 'Parent of ➔';
                    else if (relName === 'child_of') relName = 'Child of ➔';
                    else if (relName === 'spouse_of') relName = 'Spouse of ⇄';
                    else if (relName === 'self') relName = 'Self';

                    edgeHtml = `<div class="path-step-edge"><span>${relName}</span></div>`;
                }
                return `
                    <div class="path-step-node" onclick="selectPersonAndInspect('${escapeJsArg(step.node_id)}')">
                        <span class="step-name">${escapeHtml(step.node_name)}</span>
                        <span class="step-id">${escapeHtml(step.node_id)}</span>
                    </div>
                    ${edgeHtml}
                `;
            }).join('');
        }

        // Render common ancestors
        const caGrid = document.getElementById('resCommonAncestorsGrid');
        if (!data.common_ancestors || data.common_ancestors.length === 0) {
            caGrid.innerHTML = '<div class="col-span-full text-muted">No shared biological ancestors identified.</div>';
        } else {
            caGrid.innerHTML = data.common_ancestors.map(ca => `
                <div class="common-ancestor-card">
                    <div class="ca-name">${escapeHtml(ca.name)}</div>
                    <div class="badge badge-purple">${escapeHtml(ca.id)}</div>
                    <div class="ca-distance mt-2">
                        <span>Distance: ${Number(ca.total_distance) || 0} steps</span><br>
                        <small class="text-muted">(${Number(ca.distance_from_a) || 0} from A &bull; ${Number(ca.distance_from_b) || 0} from B)</small>
                    </div>
                </div>
            `).join('');
        }

        showToast(`Analyzed kinship: ${data.person_a_name} ➔ ${data.person_b_name} = ${data.relationship}`, 'success');
    } catch (err) {
        showToast('Kinship analysis error: ' + err.message, 'error');
    }
}

function selectPersonAndInspect(id) {
    switchTab('tree');
    selectPerson(id, { focus: true });
}

// ================= ROSTER TABLE =================
function renderRosterTable(filterText = '') {
    const tbody = document.getElementById('rosterTableBody');
    if (!tbody) return;

    const filtered = state.people.filter(p => {
        if (!filterText) return true;
        const q = filterText.toLowerCase();
        return p.id.toLowerCase().includes(q) || p.name.toLowerCase().includes(q);
    });

    if (filtered.length === 0) {
        tbody.innerHTML = '<tr><td colspan="7" class="text-center text-muted">No matching members found.</td></tr>';
        return;
    }

    tbody.innerHTML = filtered.map(p => `
        <tr>
            <td><strong class="font-mono text-accent">${escapeHtml(p.id)}</strong></td>
            <td><strong>${escapeHtml(p.name)}</strong></td>
            <td>${escapeHtml(p.gender || 'Unknown')}</td>
            <td>${p.birth_year ? Number(p.birth_year) : '?'}${p.death_year > 0 ? ' – ' + Number(p.death_year) : ''}</td>
            <td><span class="badge badge-purple">Gen ${Number(p.generation) || 1}</span></td>
            <td>${p.death_year > 0 ? '<span class="badge badge-danger">Deceased</span>' : (p.is_living ? '<span class="badge badge-success">Living</span>' : 'Unknown')}</td>
            <td>
                <button class="btn btn-secondary btn-sm" onclick="selectPersonAndInspect('${escapeJsArg(p.id)}')">View in Tree</button>
            </td>
        </tr>
    `).join('');
}

function filterRoster() {
    const query = document.getElementById('rosterSearch').value;
    renderRosterTable(query);
}

// ================= MODAL OPERATIONS =================
function openModal(id) {
    const m = document.getElementById(id);
    if (m) m.classList.add('active');
}

function closeModal(id) {
    const m = document.getElementById(id);
    if (m) m.classList.remove('active');
}

function getPersonById(id) {
    return state.people.find(x => x.id === id) || null;
}

function getPersonLabel(id) {
    const p = getPersonById(id);
    return p ? `${p.name} (${p.id})` : id;
}

function getParentsOf(id) {
    if (!id) return [];
    const seen = new Set();
    const res = [];
    state.parentChildEdges.forEach(e => {
        if (e.child_id === id && !seen.has(e.parent_id)) {
            seen.add(e.parent_id);
            res.push(e.parent_id);
        }
    });
    return res;
}

function getSpousesOf(id) {
    if (!id) return [];
    const seen = new Set();
    const res = [];
    state.spouseEdges.forEach(e => {
        if (e.person_a === id && !seen.has(e.person_b)) {
            seen.add(e.person_b);
            res.push(e.person_b);
        } else if (e.person_b === id && !seen.has(e.person_a)) {
            seen.add(e.person_a);
            res.push(e.person_a);
        }
    });
    return res;
}

function areSpouses(idA, idB) {
    if (!idA || !idB) return false;
    return getSpousesOf(idA).includes(idB);
}

function isParentOf(parentId, childId) {
    if (!parentId || !childId) return false;
    return state.parentChildEdges.some(e => e.parent_id === parentId && e.child_id === childId);
}

function shareParent(idA, idB) {
    if (!idA || !idB) return false;
    const pA = getParentsOf(idA);
    const pB = new Set(getParentsOf(idB));
    return pA.some(pid => pB.has(pid));
}

function shareChild(idA, idB) {
    if (!idA || !idB) return false;
    const cA = new Set();
    state.parentChildEdges.forEach(e => {
        if (e.parent_id === idA) cA.add(e.child_id);
    });
    return state.parentChildEdges.some(e => e.parent_id === idB && cA.has(e.child_id));
}

function getAncestorsSet(id) {
    const ancestors = new Set();
    if (!id) return ancestors;
    const queue = [...getParentsOf(id)];
    while (queue.length > 0) {
        const curr = queue.shift();
        if (ancestors.has(curr)) continue;
        ancestors.add(curr);
        getParentsOf(curr).forEach(p => {
            if (!ancestors.has(p)) queue.push(p);
        });
    }
    return ancestors;
}

function checkParentChildTimeline(parent, childBirthYear, childLabel) {
    if (!parent) return null;
    if (parent.birth_year > 0 && childBirthYear > 0 && parent.birth_year >= childBirthYear) {
        return `Invalid timeline: ${parent.name} (${parent.id}, born ${parent.birth_year}) cannot be born in the same year or after ${childLabel} (born ${childBirthYear}).`;
    }
    if (parent.death_year > 0 && childBirthYear > 0 && childBirthYear > parent.death_year + 1) {
        return `Invalid timeline: ${childLabel} (born ${childBirthYear}) cannot be born after parent ${parent.name} (${parent.id}) died (${parent.death_year}).`;
    }
    return null;
}

function checkSpouseTimeline(personA, personB) {
    if (!personA || !personB) return null;
    if (personA.birth_year > 0 && personB.death_year > 0 && personA.birth_year > personB.death_year) {
        return `Invalid timeline: ${personA.name} (born ${personA.birth_year}) could not be a spouse of ${personB.name} (died ${personB.death_year}).`;
    }
    if (personB.birth_year > 0 && personA.death_year > 0 && personB.birth_year > personA.death_year) {
        return `Invalid timeline: ${personB.name} (born ${personB.birth_year}) could not be a spouse of ${personA.name} (died ${personA.death_year}).`;
    }
    return null;
}

function resetSelectOptionStates(sel) {
    if (!sel) return;
    Array.from(sel.options).forEach(opt => {
        if (!opt.value) return;
        opt.disabled = false;
        if (opt.dataset.baseLabel) {
            opt.textContent = opt.dataset.baseLabel;
        }
    });
}

function markOptionDisabled(sel, id, reasonTag) {
    if (!sel || !id) return;
    const opt = Array.from(sel.options).find(o => o.value === id);
    if (opt) {
        opt.disabled = true;
        const base = opt.dataset.baseLabel || opt.textContent;
        opt.textContent = `${base} — [${reasonTag}]`;
    }
}

function initAddMemberValidation() {
    const p1Sel = document.getElementById('newParent1');
    const p2Sel = document.getElementById('newParent2');
    const spSel = document.getElementById('newSpouse');
    const idInput = document.getElementById('newId');
    const nameInput = document.getElementById('newName');
    const birthInput = document.getElementById('newBirth');
    const deathInput = document.getElementById('newDeath');

    if (p1Sel) {
        p1Sel.addEventListener('change', () => {
            const p1Id = p1Sel.value;
            if (p2Sel && (!p2Sel.value || p2Sel.dataset.autoFilled === '1')) {
                const spouses = getSpousesOf(p1Id);
                const spVal = spSel ? spSel.value : '';
                if (spouses.length === 1 && spouses[0] !== spVal) {
                    p2Sel.value = spouses[0];
                    p2Sel.dataset.autoFilled = '1';
                } else if (!p1Id && p2Sel.dataset.autoFilled === '1') {
                    p2Sel.value = '';
                    delete p2Sel.dataset.autoFilled;
                }
            }
            validateAddMemberSelection();
        });
    }

    if (p2Sel) {
        p2Sel.addEventListener('change', () => {
            delete p2Sel.dataset.autoFilled;
            validateAddMemberSelection();
        });
    }

    [spSel, idInput, nameInput, birthInput, deathInput].forEach(el => {
        if (el) {
            el.addEventListener('change', validateAddMemberSelection);
            el.addEventListener('input', validateAddMemberSelection);
        }
    });
}

function validateAddMemberSelection() {
    const warnBox = document.getElementById('addMemberWarning');
    const submitBtn = document.getElementById('btnAddMemberSubmit');
    const p1Sel = document.getElementById('newParent1');
    const p2Sel = document.getElementById('newParent2');
    const spSel = document.getElementById('newSpouse');
    const idEl = document.getElementById('newId');
    const birthEl = document.getElementById('newBirth');
    const deathEl = document.getElementById('newDeath');

    if (!p1Sel || !p2Sel || !spSel) return true;

    const p1Id = p1Sel.value;
    const p2Id = p2Sel.value;
    const spId = spSel.value;
    const newId = idEl ? idEl.value.trim().toUpperCase() : '';
    const birthYear = birthEl ? (parseInt(birthEl.value, 10) || 0) : 0;
    const deathYear = deathEl ? (parseInt(deathEl.value, 10) || 0) : 0;

    resetSelectOptionStates(p1Sel);
    resetSelectOptionStates(p2Sel);
    resetSelectOptionStates(spSel);

    // Prevent picking same person across Parent 1, Parent 2, and Spouse
    if (p1Id) markOptionDisabled(p2Sel, p1Id, 'Selected as Parent 1');
    if (p2Id) markOptionDisabled(p1Sel, p2Id, 'Selected as Parent 2');
    if (spId) {
        markOptionDisabled(p1Sel, spId, 'Selected as Spouse');
        markOptionDisabled(p2Sel, spId, 'Selected as Spouse');
    }

    // Parents and their ancestors cannot be chosen as Initial Spouse
    const blockedSpouses = new Set();
    if (p1Id) {
        blockedSpouses.add(p1Id);
        markOptionDisabled(spSel, p1Id, 'Parent 1 — cannot be Spouse');
        getAncestorsSet(p1Id).forEach(ancId => {
            blockedSpouses.add(ancId);
            markOptionDisabled(spSel, ancId, 'Ancestor via Parent 1');
        });
    }
    if (p2Id) {
        blockedSpouses.add(p2Id);
        markOptionDisabled(spSel, p2Id, 'Parent 2 — cannot be Spouse');
        getAncestorsSet(p2Id).forEach(ancId => {
            blockedSpouses.add(ancId);
            markOptionDisabled(spSel, ancId, 'Ancestor via Parent 2');
        });
    }
    // Existing children of either selected parent are siblings and cannot be spouse
    if (p1Id || p2Id) {
        state.parentChildEdges.forEach(e => {
            if ((p1Id && e.parent_id === p1Id) || (p2Id && e.parent_id === p2Id)) {
                blockedSpouses.add(e.child_id);
                markOptionDisabled(spSel, e.child_id, 'Sibling via selected parent');
            }
        });
    }

    const errors = [];
    if (newId && !/^[A-Za-z0-9_-]+$/.test(newId)) {
        errors.push('Person ID can only contain letters, numbers, hyphens, and underscores.');
    }
    if (newId && state.people.some(p => p.id === newId)) {
        errors.push(`Person ID '${newId}' already exists in the graph.`);
    }
    if (birthYear > 0 && deathYear > 0 && deathYear < birthYear) {
        errors.push(`Death year (${deathYear}) cannot be before birth year (${birthYear}).`);
    }
    if (p1Id && p2Id && p1Id === p2Id) {
        errors.push('Parent 1 and Parent 2 cannot be the same person.');
    } else if (p1Id && p2Id) {
        if (shareParent(p1Id, p2Id)) {
            errors.push(`${getPersonLabel(p1Id)} and ${getPersonLabel(p2Id)} share a parent (siblings) and cannot be selected as co-parents.`);
        } else if (findParentChildPath(p1Id, p2Id) || findParentChildPath(p2Id, p1Id)) {
            errors.push(`${getPersonLabel(p1Id)} and ${getPersonLabel(p2Id)} are in a direct ancestor-descendant line and cannot be selected as co-parents.`);
        }
    }
    if (spId && (spId === p1Id || spId === p2Id)) {
        errors.push(`A parent (${getPersonLabel(spId)}) cannot also be selected as the spouse.`);
    } else if (spId && blockedSpouses.has(spId)) {
        errors.push(`${getPersonLabel(spId)} is an ancestor of a selected parent and cannot be selected as the spouse.`);
    }

    const childLabel = document.getElementById('newName')?.value.trim() || newId || 'this new member';
    if (p1Id) {
        const tlErr = checkParentChildTimeline(getPersonById(p1Id), birthYear, childLabel);
        if (tlErr) errors.push(tlErr);
    }
    if (p2Id) {
        const tlErr = checkParentChildTimeline(getPersonById(p2Id), birthYear, childLabel);
        if (tlErr) errors.push(tlErr);
    }
    if (spId) {
        const spPerson = getPersonById(spId);
        const pseudoChild = { name: childLabel, birth_year: birthYear, death_year: deathYear };
        const spErr = checkSpouseTimeline(pseudoChild, spPerson);
        if (spErr) errors.push(spErr);
    }

    if (warnBox) {
        if (errors.length > 0) {
            warnBox.innerText = `⛔ ${errors[0]}`;
            warnBox.style.display = 'block';
        } else {
            warnBox.innerText = '';
            warnBox.style.display = 'none';
        }
    }
    if (submitBtn) {
        submitBtn.disabled = errors.length > 0;
    }
    return errors.length === 0;
}

function openAddMemberModal() {
    // Generate next ID suggestion like P16
    let nextNum = state.people.length + 1;
    let candidate = `P${nextNum < 10 ? '0' : ''}${nextNum}`;
    while (state.people.some(p => p.id === candidate)) {
        nextNum++;
        candidate = `P${nextNum < 10 ? '0' : ''}${nextNum}`;
    }

    document.getElementById('newId').value = candidate;
    document.getElementById('newName').value = '';
    document.getElementById('newBirth').value = '';
    document.getElementById('newDeath').value = '';
    document.getElementById('newBio').value = '';
    const p1 = document.getElementById('newParent1');
    const p2 = document.getElementById('newParent2');
    const sp = document.getElementById('newSpouse');
    if (p1) p1.value = '';
    if (p2) {
        p2.value = '';
        delete p2.dataset.autoFilled;
    }
    if (sp) sp.value = '';

    populatePersonDropdowns();
    validateAddMemberSelection();
    openModal('addMemberModal');
}

async function handleAddMemberSubmit(e) {
    e.preventDefault();
    if (!validateAddMemberSelection()) {
        showToast('Please fix the validation issue before creating this member.', 'error');
        return;
    }

    const deathVal = parseInt(document.getElementById('newDeath').value, 10) || 0;
    const payload = {
        id: document.getElementById('newId').value.trim().toUpperCase(),
        name: document.getElementById('newName').value.trim(),
        gender: document.getElementById('newGender').value,
        birth_year: parseInt(document.getElementById('newBirth').value, 10) || 0,
        death_year: deathVal,
        is_living: deathVal > 0 ? 0 : 1,
        bio: document.getElementById('newBio').value.trim(),
        parent_id: document.getElementById('newParent1').value,
        parent2_id: document.getElementById('newParent2').value,
        spouse_id: document.getElementById('newSpouse').value
    };

    try {
        const res = await fetch(`${API_BASE}/api/person`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
            const warnBox = document.getElementById('addMemberWarning');
            if (warnBox) {
                warnBox.innerText = `⛔ ${data.error || 'Failed to create person'}`;
                warnBox.style.display = 'block';
            }
            throw new Error(data.error || 'Failed to create person');
        }

        closeModal('addMemberModal');
        showToast(`Created family member: ${payload.name} (${payload.id})`, 'success');
        await loadAllData();
        // If Tree Studio is filtered to another cluster, reveal all clusters so the new member is visible
        if (state.activeClusterId !== 'all' && !getFilteredTreeData().people.some(p => p.id === payload.id)) {
            state.activeClusterId = 'all';
            populateClusterFilter();
            renderClustersCard();
            renderTreeSvg();
        }
        selectPerson(payload.id);
    } catch (err) {
        showToast(err.message, 'error');
    }
}

function initConnectValidation() {
    const selA = document.getElementById('connectPersonA');
    const selA2 = document.getElementById('connectPersonA2');
    const selB = document.getElementById('connectPersonB');
    if (selA) selA.addEventListener('change', validateConnectSelection);
    if (selA2) selA2.addEventListener('change', validateConnectSelection);
    if (selB) selB.addEventListener('change', validateConnectSelection);
    document.querySelectorAll('input[name="relType"]').forEach(radio => {
        radio.addEventListener('change', validateConnectSelection);
    });
}

function findParentChildPath(startId, targetId) {
    const adj = new Map();
    state.parentChildEdges.forEach(edge => {
        if (!adj.has(edge.parent_id)) adj.set(edge.parent_id, []);
        adj.get(edge.parent_id).push(edge.child_id);
    });

    const queue = [[startId]];
    const visited = new Set([startId]);

    while (queue.length > 0) {
        const path = queue.shift();
        const curr = path[path.length - 1];
        if (curr === targetId) return path;

        const children = adj.get(curr) || [];
        for (const nextId of children) {
            if (!visited.has(nextId)) {
                visited.add(nextId);
                queue.push([...path, nextId]);
            }
        }
    }
    return null;
}

function validateConnectSelection() {
    const warnBox = document.getElementById('connectWarning');
    const submitBtn = document.getElementById('btnConnectSubmit');
    const selA = document.getElementById('connectPersonA');
    const selA2 = document.getElementById('connectPersonA2');
    const selB = document.getElementById('connectPersonB');
    const relInput = document.querySelector('input[name="relType"]:checked');
    if (!warnBox || !selA || !selB || !relInput) return true;

    const relType = relInput.value;
    const aId = selA.value;
    const a2Id = (relType === 'parent_child' && selA2) ? selA2.value : '';
    const bId = selB.value;

    resetSelectOptionStates(selA);
    resetSelectOptionStates(selA2);
    resetSelectOptionStates(selB);

    if (relType === 'parent_child' && selA2) {
        if (aId) markOptionDisabled(selA2, aId, 'Selected as Parent 1');
        if (bId) markOptionDisabled(selA2, bId, 'Selected as Child');
        if (bId) {
            getParentsOf(bId).forEach(pid => markOptionDisabled(selA2, pid, 'Already a Parent'));
            getSpousesOf(bId).forEach(spId => markOptionDisabled(selA2, spId, 'Spouse of Child'));
        }
    }

    if (relType === 'spouse' && aId) {
        markOptionDisabled(selB, aId, 'Same Person');
        getSpousesOf(aId).forEach(spId => markOptionDisabled(selB, spId, 'Already Spouse'));
        state.people.forEach(p => {
            if (p.id === aId) return;
            if (findParentChildPath(p.id, aId)) {
                markOptionDisabled(selB, p.id, 'Parent/Ancestor — cannot be Spouse');
            } else if (findParentChildPath(aId, p.id)) {
                markOptionDisabled(selB, p.id, 'Child/Descendant — cannot be Spouse');
            } else if (shareParent(aId, p.id)) {
                markOptionDisabled(selB, p.id, 'Sibling — cannot be Spouse');
            }
        });
    }

    if (!aId || !bId) {
        warnBox.style.display = 'none';
        warnBox.innerText = '';
        if (submitBtn) submitBtn.disabled = false;
        return true;
    }

    const errors = [];

    if (relType === 'parent_child') {
        if (aId === bId || (a2Id && a2Id === bId)) {
            errors.push(`⚠ Self-link detected: ${getPersonLabel(bId)} cannot be their own parent and child.`);
        }
        if (a2Id && aId === a2Id) {
            errors.push('⛔ Parent 1 and Parent 2 cannot be the same person.');
        }

        const existingParents = getParentsOf(bId);
        const parentsToAdd = a2Id ? [aId, a2Id] : [aId];
        const allCandidateParents = [...new Set([...existingParents, ...parentsToAdd.filter(Boolean)])];

        for (let i = 0; i < allCandidateParents.length; i++) {
            for (let j = i + 1; j < allCandidateParents.length; j++) {
                const pA = allCandidateParents[i];
                const pB = allCandidateParents[j];
                if (shareParent(pA, pB)) {
                    errors.push(`⛔ Invalid relationship: ${getPersonLabel(pA)} and ${getPersonLabel(pB)} share a parent (siblings) and cannot be co-parents.`);
                } else if (findParentChildPath(pA, pB) || findParentChildPath(pB, pA)) {
                    errors.push(`⛔ Invalid relationship: ${getPersonLabel(pA)} and ${getPersonLabel(pB)} are in a direct ancestor-descendant line and cannot be co-parents.`);
                }
            }
        }

        parentsToAdd.forEach(pid => {
            if (!pid || pid === bId) return;
            if (isParentOf(pid, bId)) {
                errors.push(`⚠ Duplicate link: ${getPersonLabel(pid)} is already recorded as a parent of ${getPersonLabel(bId)}.`);
            } else if (areSpouses(pid, bId)) {
                errors.push(`⛔ Invalid relationship: ${getPersonLabel(pid)} and ${getPersonLabel(bId)} are already spouses. A spouse cannot be a parent.`);
            } else if (shareChild(pid, bId)) {
                errors.push(`⛔ Invalid relationship: ${getPersonLabel(pid)} and ${getPersonLabel(bId)} share a common child (co-parents) and cannot be parent and child.`);
            } else if (shareParent(pid, bId)) {
                errors.push(`⛔ Invalid relationship: ${getPersonLabel(pid)} and ${getPersonLabel(bId)} share a parent (siblings).`);
            } else {
                const reachPath = findParentChildPath(bId, pid);
                if (reachPath) {
                    errors.push(`⛔ Cycle detected: ${getPersonLabel(bId)} can already reach ${getPersonLabel(pid)} (${reachPath.join(' → ')}). Setting ${getPersonLabel(pid)} as parent of ${getPersonLabel(bId)} would create an ancestral loop.`);
                }
            }

            const pObj = getPersonById(pid);
            const cObj = getPersonById(bId);
            if (pObj && cObj) {
                const tlErr = checkParentChildTimeline(pObj, cObj.birth_year, getPersonLabel(bId));
                if (tlErr) errors.push(`⛔ ${tlErr}`);
            }
        });

        const newUniqueParents = parentsToAdd.filter((pid, idx) => pid && parentsToAdd.indexOf(pid) === idx && !isParentOf(pid, bId));
        if (existingParents.length >= 2) {
            const names = existingParents.map(getPersonLabel).join(' and ');
            errors.push(`⛔ Maximum 2 parents allowed: ${getPersonLabel(bId)} already has 2 parents (${names}).`);
        } else if (existingParents.length + newUniqueParents.length > 2) {
            errors.push(`⛔ Too many parents: ${getPersonLabel(bId)} already has 1 parent (${getPersonLabel(existingParents[0])}), so you can only add 1 more parent.`);
        }
    } else {
        if (aId === bId) {
            errors.push(`⚠ Self-link detected: ${getPersonLabel(aId)} cannot be connected as their own spouse.`);
        } else if (areSpouses(aId, bId)) {
            errors.push(`⚠ Duplicate link: ${getPersonLabel(aId)} and ${getPersonLabel(bId)} are already recorded as spouses.`);
        } else {
            const pAtoB = findParentChildPath(aId, bId);
            const pBtoA = findParentChildPath(bId, aId);
            if (pAtoB) {
                errors.push(`⛔ Invalid relationship: ${getPersonLabel(aId)} is an ancestor of ${getPersonLabel(bId)} (${pAtoB.join(' → ')}). A parent or ancestor cannot be a spouse.`);
            } else if (pBtoA) {
                errors.push(`⛔ Invalid relationship: ${getPersonLabel(bId)} is an ancestor of ${getPersonLabel(aId)} (${pBtoA.join(' → ')}). A parent or ancestor cannot be a spouse.`);
            } else if (shareParent(aId, bId)) {
                errors.push(`⛔ Invalid relationship: ${getPersonLabel(aId)} and ${getPersonLabel(bId)} share a parent (siblings) and cannot be linked as spouses.`);
            } else {
                const spTlErr = checkSpouseTimeline(getPersonById(aId), getPersonById(bId));
                if (spTlErr) errors.push(`⛔ ${spTlErr}`);
            }
        }
    }

    if (errors.length > 0) {
        warnBox.innerText = errors[0];
        warnBox.style.display = 'block';
        if (submitBtn) submitBtn.disabled = true;
        return false;
    }

    warnBox.style.display = 'none';
    warnBox.innerText = '';
    if (submitBtn) submitBtn.disabled = false;
    return true;
}

function openConnectModal() {
    populatePersonDropdowns();
    document.getElementById('connectWarning').style.display = 'none';
    const selA = document.getElementById('connectPersonA');
    const selA2 = document.getElementById('connectPersonA2');
    const selB = document.getElementById('connectPersonB');

    if (selA2) selA2.value = '';
    if (selB) selB.value = '';
    if (selA) {
        selA.value = state.selectedPersonId || '';
    }

    updateConnectFormLabels();
    openModal('connectModal');
}

function updateConnectFormLabels() {
    const isParentChild = document.querySelector('input[name="relType"]:checked').value === 'parent_child';
    document.getElementById('lblConnectA').innerText = isParentChild ? 'Parent 1 (Progenitor)' : 'Person A';
    document.getElementById('lblConnectB').innerText = isParentChild ? 'Child (Descendant)' : 'Person B';
    const p2Group = document.getElementById('connectParent2Group');
    const selA2 = document.getElementById('connectPersonA2');
    const unkBtn = document.getElementById('btnConnectUnknownParent');
    if (p2Group) p2Group.style.display = isParentChild ? 'block' : 'none';
    if (unkBtn) unkBtn.style.display = isParentChild ? 'inline-flex' : 'none';
    if (!isParentChild && selA2) selA2.value = '';
    validateConnectSelection();
}

async function handleConnectSubmit(e) {
    e.preventDefault();
    if (!validateConnectSelection()) {
        showToast('Please resolve the relationship validation warning first.', 'error');
        return;
    }

    const relType = document.querySelector('input[name="relType"]:checked').value;
    const aId = document.getElementById('connectPersonA').value;
    const a2Id = (relType === 'parent_child' && document.getElementById('connectPersonA2'))
        ? document.getElementById('connectPersonA2').value
        : '';
    const bId = document.getElementById('connectPersonB').value;

    const requests = [];
    if (relType === 'parent_child') {
        requests.push({ type: 'parent_child', parent_id: aId, child_id: bId });
        if (a2Id) {
            requests.push({ type: 'parent_child', parent_id: a2Id, child_id: bId });
        }
    } else {
        requests.push({ type: 'spouse', person_a: aId, person_b: bId });
    }

    try {
        for (const payload of requests) {
            const res = await fetch(`${API_BASE}/api/relationship`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            const data = await res.json();
            if (!res.ok || !data.success) {
                const warnBox = document.getElementById('connectWarning');
                warnBox.innerText = `⛔ Validation Error: ${data.error}`;
                warnBox.style.display = 'block';
                await loadAllData();
                throw new Error(data.error);
            }
        }

        closeModal('connectModal');
        showToast(
            requests.length > 1
                ? 'Both parents successfully connected to child in C graph!'
                : 'Relationship successfully connected in C graph!',
            'success'
        );
        await loadAllData();
        if (state.selectedPersonId) selectPerson(state.selectedPersonId);
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function unlinkRelationship(relType, idA, idB) {
    const label = relType === 'spouse'
        ? `Remove spouse link between ${getPersonLabel(idA)} and ${getPersonLabel(idB)}?`
        : `Remove parent-child link (${getPersonLabel(idA)} → ${getPersonLabel(idB)})?`;
    if (!confirm(label)) return;

    const payload = relType === 'spouse'
        ? { type: 'spouse', person_a: idA, person_b: idB }
        : { type: 'parent_child', parent_id: idA, child_id: idB };

    try {
        const res = await fetch(`${API_BASE}/api/relationship`, {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error || 'Failed to remove relationship');

        showToast('Relationship removed and generations recalculated.', 'success');
        await loadAllData();
        if (state.selectedPersonId) selectPerson(state.selectedPersonId);
    } catch (err) {
        showToast(err.message, 'error');
    }
}

function openEditSelectedModal() {
    if (!state.selectedPersonId) return;
    const p = state.people.find(x => x.id === state.selectedPersonId);
    if (!p) return;

    document.getElementById('editId').value = p.id;
    document.getElementById('editIdDisplay').value = p.id;
    document.getElementById('editName').value = p.name;
    document.getElementById('editGender').value = p.gender || 'Unknown';
    document.getElementById('editBirth').value = p.birth_year || '';
    document.getElementById('editDeath').value = p.death_year || '';
    document.getElementById('editBio').value = p.bio || '';
    const warnBox = document.getElementById('editMemberWarning');
    if (warnBox) {
        warnBox.innerText = '';
        warnBox.style.display = 'none';
    }

    openModal('editMemberModal');
}

async function handleEditMemberSubmit(e) {
    e.preventDefault();
    const id = document.getElementById('editId').value;
    const birthYear = parseInt(document.getElementById('editBirth').value, 10) || 0;
    const deathYear = parseInt(document.getElementById('editDeath').value, 10) || 0;
    const warnBox = document.getElementById('editMemberWarning');

    if (birthYear > 0 && deathYear > 0 && deathYear < birthYear) {
        const msg = `Death year (${deathYear}) cannot be before birth year (${birthYear}).`;
        if (warnBox) {
            warnBox.innerText = `⛔ ${msg}`;
            warnBox.style.display = 'block';
        }
        showToast(msg, 'error');
        return;
    }

    const payload = {
        id: id,
        name: document.getElementById('editName').value.trim(),
        gender: document.getElementById('editGender').value,
        birth_year: birthYear,
        death_year: deathYear,
        is_living: deathYear > 0 ? 0 : 1,
        bio: document.getElementById('editBio').value.trim()
    };

    try {
        const res = await fetch(`${API_BASE}/api/person`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
            if (warnBox) {
                warnBox.innerText = `⛔ ${data.error || 'Failed to update'}`;
                warnBox.style.display = 'block';
            }
            throw new Error(data.error || 'Failed to update');
        }

        closeModal('editMemberModal');
        showToast('Member details updated.', 'success');
        await loadAllData();
        selectPerson(id);
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function deleteSelectedPerson() {
    if (!state.selectedPersonId) return;
    const p = state.people.find(x => x.id === state.selectedPersonId);
    const pName = p ? p.name : state.selectedPersonId;

    if (!confirm(`Are you sure you want to delete ${pName} (${state.selectedPersonId})?\n\nThis will remove all associated parent-child and spouse connections while preserving graph consistency.`)) {
        return;
    }

    try {
        const res = await fetch(`${API_BASE}/api/person?id=${encodeURIComponent(state.selectedPersonId)}`, {
            method: 'DELETE'
        });
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error || 'Delete failed');

        showToast(`Removed ${pName} and cascaded graph edge updates.`, 'success');
        clearTreeSelection();
        await loadAllData();
    } catch (err) {
        showToast(err.message, 'error');
    }
}

// ================= STORAGE OPERATIONS =================
async function saveToDisk() {
    try {
        const res = await fetch(`${API_BASE}/api/save`, { method: 'POST' });
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error || 'Save failed');
        showToast('Family records persistently written to C data files!', 'success');
    } catch (err) {
        showToast('Save error: ' + err.message, 'error');
    }
}

async function loadFromDisk() {
    try {
        const res = await fetch(`${API_BASE}/api/load`, { method: 'POST' });
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error || 'Load failed');
        showToast('Reloaded family tree from persistent files.', 'success');
        clearTreeSelection();
        await loadAllData();
    } catch (err) {
        showToast('Load error: ' + err.message, 'error');
    }
}

async function createUnknownParentPlaceholder(targetSelectId) {
    let idx = 1;
    let candidate = 'UNK-01';
    while (state.people.some(p => p.id.toUpperCase() === candidate)) {
        idx++;
        candidate = `UNK-${idx < 10 ? '0' : ''}${idx}`;
    }

    const payload = {
        id: candidate,
        name: `Unknown Parent (${candidate})`,
        gender: 'Unknown',
        birth_year: 0,
        death_year: 0,
        is_living: 0,
        bio: 'Placeholder node created to link siblings or incomplete lineages.'
    };

    try {
        const res = await fetch(`${API_BASE}/api/person`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
            throw new Error(data.error || 'Failed to create placeholder parent.');
        }

        await loadAllData();
        const sel = document.getElementById(targetSelectId);
        if (sel) {
            sel.value = candidate;
            sel.dispatchEvent(new Event('change'));
        }
        showToast(`Created placeholder ${candidate} — link siblings under this node anytime.`, 'success');
    } catch (err) {
        showToast('Placeholder error: ' + err.message, 'error');
    }
}

async function clearFamilyGraph() {
    if (!confirm('Clear the current family graph in memory to start completely blank?\n\nTip: Your saved files on disk are untouched until you click Save to Disk.')) {
        return;
    }
    try {
        const res = await fetch(`${API_BASE}/api/clear`, { method: 'POST' });
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error || 'Clear failed');
        state.activeClusterId = 'all';
        clearTreeSelection();
        await loadAllData();
        showToast('Graph cleared. Ready to start building from scratch!', 'success');
    } catch (err) {
        showToast('Clear error: ' + err.message, 'error');
    }
}

async function resetToSample() {
    if (!confirm('Reset family tree to the default Montgomery-Sterling Dynasty sample dataset?')) return;
    try {
        const res = await fetch(`${API_BASE}/api/reset`, { method: 'POST' });
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error || 'Reset failed');
        showToast('Reset to rich 4-generation sample dataset.', 'success');
        clearTreeSelection();
        await loadAllData();
    } catch (err) {
        showToast('Reset error: ' + err.message, 'error');
    }
}

// ================= HERO MINI PREVIEW =================
function renderHeroPreview() {
    const svg = document.getElementById('heroSvg');
    if (!svg) return;
    svg.innerHTML = '';

    const nodes = [
        { id: 'P01', name: 'Arthur', x: 260, y: 35, role: 'Patriarch' },
        { id: 'P02', name: 'Eleanor', x: 420, y: 35, role: 'Matriarch' },
        { id: 'P03', name: 'Julian', x: 200, y: 125, role: 'Son' },
        { id: 'P05', name: 'Beatrice', x: 480, y: 125, role: 'Daughter' },
        { id: 'P08', name: 'Lucas', x: 140, y: 205, role: 'Grandson' },
        { id: 'P09', name: 'Maya', x: 270, y: 205, role: 'Granddaughter' },
        { id: 'P10', name: 'Sophia', x: 480, y: 205, role: 'Granddaughter' }
    ];

    const edges = [
        { from: 'P01', to: 'P02', type: 'spouse' },
        { from: 'P01', to: 'P03', type: 'pc' },
        { from: 'P02', to: 'P03', type: 'pc' },
        { from: 'P01', to: 'P05', type: 'pc' },
        { from: 'P02', to: 'P05', type: 'pc' },
        { from: 'P03', to: 'P08', type: 'pc' },
        { from: 'P03', to: 'P09', type: 'pc' },
        { from: 'P05', to: 'P10', type: 'pc' }
    ];

    // Render preview edges
    edges.forEach(e => {
        const n1 = nodes.find(n => n.id === e.from);
        const n2 = nodes.find(n => n.id === e.to);
        if (!n1 || !n2) return;

        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        if (e.type === 'spouse') {
            path.setAttribute('d', `M ${n1.x + 42} ${n1.y} L ${n2.x - 42} ${n2.y}`);
            path.setAttribute('stroke', '#c2841b');
            path.setAttribute('stroke-dasharray', '5, 4');
            path.setAttribute('stroke-width', '2');
        } else {
            path.setAttribute('d', `M ${n1.x} ${n1.y + 18} C ${n1.x} ${n1.y + 54}, ${n2.x} ${n2.y - 54}, ${n2.x} ${n2.y - 18}`);
            path.setAttribute('stroke', '#245580');
            path.setAttribute('stroke-width', '1.8');
            path.setAttribute('fill', 'none');
        }
        svg.appendChild(path);
    });

    // Render archival index-card preview nodes
    nodes.forEach(n => {
        const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        g.setAttribute('transform', `translate(${n.x}, ${n.y})`);
        g.style.cursor = 'pointer';

        const shadow = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        shadow.setAttribute('x', '-40');
        shadow.setAttribute('y', '-15');
        shadow.setAttribute('width', '84');
        shadow.setAttribute('height', '34');
        shadow.setAttribute('rx', '4');
        const isDark = document.documentElement.dataset.theme === 'dark';
        shadow.setAttribute('fill', isDark ? '#070706' : '#171614');

        const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        rect.setAttribute('x', '-42');
        rect.setAttribute('y', '-17');
        rect.setAttribute('width', '84');
        rect.setAttribute('height', '34');
        rect.setAttribute('rx', '4');
        rect.setAttribute('fill', isDark ? '#1c1a17' : '#fdfbf7');
        rect.setAttribute('stroke', isDark ? '#4c473f' : '#171614');
        rect.setAttribute('stroke-width', '1.5');

        const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        text.setAttribute('text-anchor', 'middle');
        text.setAttribute('y', '4');
        text.setAttribute('fill', isDark ? '#eae4d8' : '#171614');
        text.setAttribute('font-size', '11');
        text.setAttribute('font-weight', '700');
        text.setAttribute('font-family', 'Space Grotesk, sans-serif');
        text.textContent = n.name;

        g.appendChild(shadow);
        g.appendChild(rect);
        g.appendChild(text);
        g.addEventListener('mouseenter', () => rect.setAttribute('fill', isDark ? '#2d251b' : '#fbf2de'));
        g.addEventListener('mouseleave', () => rect.setAttribute('fill', isDark ? '#1c1a17' : '#fdfbf7'));
        g.addEventListener('click', () => {
            switchTab('tree');
            selectPerson(n.id, { focus: true });
        });
        svg.appendChild(g);
    });
}

// ================= UTILITIES =================
function showToast(msg, type = 'info') {
    const container = document.getElementById('toastContainer');
    if (!container) return;

    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.innerHTML = `<span>${type === 'success' ? '✓' : type === 'error' ? '⚠' : 'ℹ'}</span> <span>${escapeHtml(msg)}</span>`;

    container.appendChild(toast);
    setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateY(8px)';
        setTimeout(() => toast.remove(), 300);
    }, 3800);
}

function escapeHtml(text) {
    if (!text) return '';
    return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function escapeJsArg(text) {
    if (!text) return '';
    return String(text).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

// ================= TAB 6: INDEPENDENT ALGORITHM VISUALIZER =================
const VIZ_DEMO_PEOPLE = [
    { id: 'P01', name: 'Arthur', gen: 1, x: 210, y: 20 },
    { id: 'P02', name: 'Eleanor', gen: 1, x: 410, y: 20 },
    { id: 'P03', name: 'Julian', gen: 2, x: 140, y: 130 },
    { id: 'P04', name: 'Clara', gen: 2, x: 310, y: 130 },
    { id: 'P05', name: 'Beatrice', gen: 2, x: 490, y: 130 },
    { id: 'P06', name: 'Lucas', gen: 3, x: 70, y: 250 },
    { id: 'P07', name: 'Maya', gen: 3, x: 245, y: 250 },
    { id: 'P08', name: 'Marcus', gen: 3, x: 490, y: 250 },
    { id: 'P09', name: 'Leo', gen: 4, x: 70, y: 375 },
    { id: 'P10', name: 'Nora', gen: 4, x: 245, y: 375 }
];

const VIZ_DEMO_EDGES = [
    ['P01', 'P03'], ['P02', 'P03'],
    ['P01', 'P05'], ['P02', 'P05'],
    ['P03', 'P06'], ['P04', 'P06'],
    ['P03', 'P07'], ['P04', 'P07'],
    ['P05', 'P08'],
    ['P06', 'P09'],
    ['P07', 'P10']
];

const VIZ_DEMO_SPOUSES = [['P01', 'P02'], ['P03', 'P04']];

const VIZ_MODE_META = {
    generations: {
        title: 'FIFO Queue (BFS Generation Partitioning)',
        badge: 'O(V + E)',
        func: 'algorithms.c → algo_compute_generations()',
        use: 'Use case: Automatically ranks founders as Gen 1, pushes Gen + 1 downward to children, and aligns unparented spouses horizontally.',
        showStart: false,
        showTarget: false,
        stackMode: false,
        fLabel: 'Queue (Front → Back)',
        vLabel: 'Assigned Generations'
    },
    descendants: {
        title: 'FIFO Queue (BFS Descendants)',
        badge: 'O(V + E)',
        func: 'algorithms.c → algo_get_descendants()',
        use: 'Use case: Lists children, then grandchildren level-by-level without visiting two-parent convergence nodes twice.',
        showStart: true,
        showTarget: false,
        stackMode: false,
        fLabel: 'Queue (Front → Back)',
        vLabel: 'Visited Order'
    },
    ancestors: {
        title: 'LIFO Stack (Iterative DFS Ancestors)',
        badge: 'O(V + E)',
        func: 'algorithms.c → algo_get_ancestors()',
        use: 'Use case: Climbs parent pointers using a heap Stack so deep lineages never overflow the C call stack.',
        showStart: true,
        showTarget: false,
        stackMode: true,
        fLabel: 'Stack (Top at top)',
        vLabel: 'Visited Ancestors'
    },
    cycle: {
        title: 'LIFO Stack (DFS Cycle Detection)',
        badge: 'O(V + E)',
        func: 'graph.c / algorithms.c → algo_detect_cycle()',
        use: 'Use case: Runs before adding parent → child in Connect Modal. Proves a descendant is already reachable from the ancestor and rejects the loop.',
        showStart: false,
        showTarget: false,
        stackMode: true,
        fLabel: 'Stack (Top at top)',
        vLabel: 'Reachable Descendants'
    },
    kinship: {
        title: 'Queue BFS + LCA Set Intersection',
        badge: 'O(V + E)',
        func: 'algorithms.c → algo_find_relationship_path() + algo_classify_relationship()',
        use: 'Use case: Powers Kinship Explorer. Unweighted BFS finds the shortest hop path across parent, child, and spouse edges, then intersects ancestors for LCA.',
        showStart: false,
        showTarget: false,
        stackMode: false,
        fLabel: 'BFS Queue',
        vLabel: 'Shortest Path & LCA'
    },
    hashmap: {
        title: 'Chained HashMap (DJB2, 127 Buckets)',
        badge: 'O(1) Avg',
        func: 'hashmap.c → hash_string() + hashmap_put()',
        use: 'Use case: Gives O(1) lookup from any string ID to its GraphVertex* pointer. Collisions chain via linked list inside the bucket.',
        showStart: false,
        showTarget: false,
        stackMode: false,
        fLabel: 'Active Hash Calculation',
        vLabel: 'Stored Keys'
    }
};

const vizApp = {
    initialized: false,
    mode: 'generations',
    source: 'demo',
    startId: 'P01',
    targetId: 'P08',
    steps: [],
    stepIdx: 0,
    timer: null,
    speed: 850,
    data: null
};

function vizDjb2Mod127(str) {
    let hash = 5381;
    for (let i = 0; i < str.length; i++) {
        hash = (((hash << 5) + hash) + str.charCodeAt(i)) >>> 0;
    }
    return hash % 127;
}

function vizBuildDataset() {
    if (vizApp.source === 'demo' || !state.people || state.people.length === 0) {
        return {
            isLiveEmpty: vizApp.source === 'live' && (!state.people || state.people.length === 0),
            people: VIZ_DEMO_PEOPLE.map(p => ({ ...p })),
            edges: VIZ_DEMO_EDGES.map(e => [...e]),
            spouses: VIZ_DEMO_SPOUSES.map(s => [...s]),
            cardW: 116,
            cardH: 58,
            viewW: 680,
            viewH: 475
        };
    }

    const cardW = 118;
    const cardH = 56;
    const gapX = 24;
    const gapY = 56;

    const genMap = new Map();
    state.people.forEach(p => {
        const g = p.generation || 1;
        if (!genMap.has(g)) genMap.set(g, []);
        genMap.get(g).push(p);
    });

    const sortedGens = Array.from(genMap.keys()).sort((a, b) => a - b);
    let maxCols = 1;
    const positioned = [];

    // Order spouses adjacent in each generation row
    const rows = sortedGens.map(gen => {
        const list = genMap.get(gen);
        const ordered = [];
        const seen = new Set();
        list.forEach(p => {
            if (seen.has(p.id)) return;
            ordered.push(p);
            seen.add(p.id);
            const sp = state.spouseEdges.find(s =>
                (s.person_a === p.id && list.some(x => x.id === s.person_b)) ||
                (s.person_b === p.id && list.some(x => x.id === s.person_a))
            );
            if (sp) {
                const spId = sp.person_a === p.id ? sp.person_b : sp.person_a;
                const spNode = list.find(x => x.id === spId);
                if (spNode && !seen.has(spId)) {
                    ordered.push(spNode);
                    seen.add(spId);
                }
            }
        });
        if (ordered.length > maxCols) maxCols = ordered.length;
        return { gen, ordered };
    });

    const viewW = Math.max(680, maxCols * (cardW + gapX) + 32);
    const viewH = Math.max(475, rows.length * (cardH + gapY) + 36);

    rows.forEach((row, rIdx) => {
        const rowW = row.ordered.length * cardW + Math.max(0, row.ordered.length - 1) * gapX;
        const startX = Math.max(20, (viewW - rowW) / 2);
        const y = 22 + rIdx * (cardH + gapY);
        row.ordered.forEach((p, idx) => {
            positioned.push({
                id: p.id,
                name: (p.name || p.id).split(' ')[0],
                fullName: p.name || p.id,
                gen: p.generation || 1,
                x: Math.round(startX + idx * (cardW + gapX)),
                y: Math.round(y)
            });
        });
    });

    return {
        isLiveEmpty: false,
        people: positioned,
        edges: state.parentChildEdges.map(e => [e.parent_id, e.child_id]),
        spouses: state.spouseEdges.map(s => [s.person_a, s.person_b]),
        cardW,
        cardH,
        viewW,
        viewH
    };
}

function vizChildrenOf(data, id) {
    return data.edges.filter(e => e[0] === id).map(e => e[1]);
}

function vizParentsOf(data, id) {
    return data.edges.filter(e => e[1] === id).map(e => e[0]);
}

function vizSpousesOf(data, id) {
    return data.spouses.filter(s => s[0] === id || s[1] === id).map(s => (s[0] === id ? s[1] : s[0]));
}

function vizAllNeighbors(data, id) {
    return [...vizParentsOf(data, id), ...vizChildrenOf(data, id), ...vizSpousesOf(data, id)];
}

function vizEdgeKeySpouse(a, b) {
    return a < b ? `spouse:${a}|${b}` : `spouse:${b}|${a}`;
}

function vizFindAncestorsDist(data, startId) {
    const dist = new Map();
    const q = [[startId, 0]];
    dist.set(startId, 0);
    while (q.length > 0) {
        const [curr, d] = q.shift();
        for (const p of vizParentsOf(data, curr)) {
            if (!dist.has(p)) {
                dist.set(p, d + 1);
                q.push([p, d + 1]);
            }
        }
    }
    dist.delete(startId);
    return dist;
}

function vizFindDeepestLineagePair(data) {
    const roots = data.people.filter(p => vizParentsOf(data, p.id).length === 0).map(p => p.id);
    const seeds = roots.length > 0 ? roots : data.people.map(p => p.id);
    let best = null;

    for (const root of seeds) {
        const q = [[root, 0]];
        const seen = new Set([root]);
        while (q.length > 0) {
            const [curr, d] = q.shift();
            if (d > 0 && (!best || d > best.depth)) {
                best = { ancestor: root, descendant: curr, depth: d };
            }
            for (const ch of vizChildrenOf(data, curr)) {
                if (!seen.has(ch)) {
                    seen.add(ch);
                    q.push([ch, d + 1]);
                }
            }
        }
    }
    return best;
}

function vizBuildSteps(data) {
    const m = vizApp.mode;
    const steps = [];
    const trace = [];

    if (data.isLiveEmpty) {
        steps.push({
            current: null, edge: null, frontier: [], visited: [], lca: [], pathEdges: [],
            desc: 'Live Family Graph is empty. Add a member or switch Graph source back to Demo Sample.',
            trace: ['[INFO] Live Family Graph has 0 vertices.']
        });
        return steps;
    }

    if (m === 'generations') {
        const genMap = {};
        data.people.forEach(p => { genMap[p.id] = 1; });
        const roots = data.people.filter(p => vizParentsOf(data, p.id).length === 0).map(p => p.id);
        const q = [...roots];
        const order = [];
        trace.push(`[INIT] All vertices start at Gen 1. Seed Queue with roots (in_degree = 0): ${roots.join(', ') || 'None'}`);
        steps.push({
            current: null, edge: null, frontier: [...q], visited: [], lca: [],
            desc: `Seed Queue with founders (in_degree = 0): ${roots.join(', ') || 'None'} at Gen 1.`,
            trace: [...trace]
        });

        let guard = 0;
        const maxSteps = (data.people.length + 2) * (data.people.length + 2);
        while (q.length && guard < maxSteps) {
            guard++;
            const curr = q.shift();
            const label = `${curr}(G${genMap[curr]})`;
            const prevIdx = order.findIndex(x => x.startsWith(curr + '('));
            if (prevIdx >= 0) order[prevIdx] = label;
            else order.push(label);

            trace.push(`[QUEUE DEQ] ${curr} (Gen ${genMap[curr]})`);
            steps.push({
                current: curr, edge: null, frontier: [...q], visited: [...order], lca: [],
                desc: `Dequeue ${curr} (Gen ${genMap[curr]}). Propagate Gen ${genMap[curr] + 1} to children & align unparented spouses.`,
                trace: [...trace]
            });

            vizChildrenOf(data, curr).forEach(ch => {
                if (genMap[ch] < genMap[curr] + 1) {
                    genMap[ch] = genMap[curr] + 1;
                    q.push(ch);
                    trace.push(`[QUEUE ENQ] ${ch} → Gen ${genMap[ch]}`);
                    steps.push({
                        current: curr, edge: `${curr}->${ch}`, frontier: [...q], visited: [...order], lca: [],
                        desc: `Assign ${ch} = Gen ${genMap[ch]} and enqueue.`,
                        trace: [...trace]
                    });
                }
            });

            vizSpousesOf(data, curr).forEach(sp => {
                if (vizParentsOf(data, sp).length === 0 && genMap[sp] < genMap[curr]) {
                    genMap[sp] = genMap[curr];
                    q.push(sp);
                    trace.push(`[SPOUSE ALIGN] ${sp} (in_degree=0) → Gen ${genMap[sp]}`);
                    steps.push({
                        current: curr, edge: vizEdgeKeySpouse(curr, sp), frontier: [...q], visited: [...order], lca: [],
                        desc: `Align unparented spouse ${sp} to Gen ${genMap[sp]} and enqueue.`,
                        trace: [...trace]
                    });
                }
            });
        }

        trace.push(`[DONE] All ${data.people.length} vertices ranked by generation.`);
        steps.push({
            current: null, edge: null, frontier: [], visited: [...order], lca: [],
            desc: 'All generations assigned cleanly!',
            trace: [...trace]
        });
        return steps;
    }

    if (m === 'descendants') {
        const start = data.people.some(p => p.id === vizApp.startId) ? vizApp.startId : data.people[0].id;
        const visited = new Set([start]);
        const q = [start];
        const order = [];
        trace.push(`[QUEUE ENQ] ${start}`);
        steps.push({
            current: null, edge: null, frontier: [...q], visited: [], lca: [],
            desc: `Enqueue start node ${start} into FIFO Queue.`,
            trace: [...trace]
        });

        while (q.length) {
            const curr = q.shift();
            order.push(curr);
            trace.push(`[QUEUE DEQ] ${curr}`);
            steps.push({
                current: curr, edge: null, frontier: [...q], visited: [...order], lca: [],
                desc: `Dequeue ${curr} and check children list.`,
                trace: [...trace]
            });

            vizChildrenOf(data, curr).forEach(ch => {
                if (!visited.has(ch)) {
                    visited.add(ch);
                    q.push(ch);
                    trace.push(`[QUEUE ENQ] ${ch} via ${curr} -> ${ch}`);
                    steps.push({
                        current: curr, edge: `${curr}->${ch}`, frontier: [...q], visited: [...order], lca: [],
                        desc: `Enqueue unvisited child ${ch} at back of Queue.`,
                        trace: [...trace]
                    });
                } else {
                    trace.push(`[SKIP] ${ch} already in visited HashMap`);
                }
            });
        }

        trace.push(`[DONE] Descendants order: ${order.join(' → ')}`);
        steps.push({
            current: null, edge: null, frontier: [], visited: [...order], lca: [],
            desc: `BFS complete! Visited: ${order.join(' → ')}`,
            trace: [...trace]
        });
        return steps;
    }

    if (m === 'ancestors') {
        const start = data.people.some(p => p.id === vizApp.startId) ? vizApp.startId : data.people[0].id;
        const visited = new Set([start]);
        const st = [start];
        const order = [];
        trace.push(`[STACK PUSH] ${start}`);
        steps.push({
            current: null, edge: null, frontier: [...st], visited: [], lca: [],
            desc: `Push ${start} onto LIFO Stack.`,
            trace: [...trace]
        });

        while (st.length) {
            const curr = st.pop();
            order.push(curr);
            trace.push(`[STACK POP] ${curr}`);
            steps.push({
                current: curr, edge: null, frontier: [...st], visited: [...order], lca: [],
                desc: `Pop ${curr} from top of Stack and inspect parents list.`,
                trace: [...trace]
            });

            [...vizParentsOf(data, curr)].reverse().forEach(par => {
                if (!visited.has(par)) {
                    visited.add(par);
                    st.push(par);
                    trace.push(`[STACK PUSH] ${par} via ${par} -> ${curr}`);
                    steps.push({
                        current: curr, edge: `${par}->${curr}`, frontier: [...st], visited: [...order], lca: [],
                        desc: `Push parent ${par} onto Stack (explored next).`,
                        trace: [...trace]
                    });
                }
            });
        }

        trace.push(`[DONE] Ancestors traced: ${order.join(' → ')}`);
        steps.push({
            current: null, edge: null, frontier: [], visited: [...order], lca: [],
            desc: `Iterative DFS complete! Ancestors: ${order.join(' → ')}`,
            trace: [...trace]
        });
        return steps;
    }

    if (m === 'cycle') {
        let ancId = 'P01';
        let descId = 'P09';
        if (vizApp.source === 'live') {
            const pair = vizFindDeepestLineagePair(data);
            if (!pair) {
                steps.push({
                    current: null, edge: null, blockedPair: null, frontier: [], visited: [], lca: [],
                    desc: 'Live graph has no parent-child edges yet. Connect a parent and child first to simulate cycle detection.',
                    trace: ['[INFO] No parent-child lineage available for cycle demo.']
                });
                return steps;
            }
            ancId = pair.ancestor;
            descId = pair.descendant;
        }

        const st = [ancId];
        const visited = new Set([ancId]);
        const order = [];
        trace.push(`[REQUEST] Candidate edge ${descId} → ${ancId}`);
        trace.push(`[CYCLE CHECK] Start iterative DFS from ${ancId} along children...`);
        steps.push({
            current: null, edge: null, blockedPair: [descId, ancId], frontier: [...st], visited: [], lca: [],
            desc: `Test invalid edge ${descId} → ${ancId}. Run DFS from ${ancId} to see if ${descId} is already a descendant.`,
            trace: [...trace]
        });

        while (st.length) {
            const curr = st.pop();
            order.push(curr);
            trace.push(`[STACK POP] ${curr}`);
            if (curr === descId) {
                trace.push(`[CYCLE DETECTED!] ${descId} is reachable from ${ancId} → REJECT EDGE`);
                steps.push({
                    current: descId, edge: null, blockedPair: [descId, ancId], frontier: [...st], visited: [...order], lca: [],
                    desc: `Reached ${descId}! Adding ${descId} → ${ancId} would create a cycle. Backend rejects edge.`,
                    trace: [...trace]
                });
                break;
            }

            steps.push({
                current: curr, edge: null, blockedPair: [descId, ancId], frontier: [...st], visited: [...order], lca: [],
                desc: `Pop ${curr}: not ${descId} yet, push children onto Stack.`,
                trace: [...trace]
            });

            [...vizChildrenOf(data, curr)].reverse().forEach(ch => {
                if (!visited.has(ch)) {
                    visited.add(ch);
                    st.push(ch);
                    trace.push(`[STACK PUSH] ${ch} via ${curr} -> ${ch}`);
                    steps.push({
                        current: curr, edge: `${curr}->${ch}`, blockedPair: [descId, ancId], frontier: [...st], visited: [...order], lca: [],
                        desc: `Push ${ch} onto Stack.`,
                        trace: [...trace]
                    });
                }
            });
        }
        return steps;
    }

    if (m === 'kinship') {
        let start = 'P06';
        let target = 'P08';
        if (vizApp.source === 'live') {
            start = data.people.some(p => p.id === vizApp.startId) ? vizApp.startId : data.people[0].id;
            const fallbackTarget = data.people.find(p => p.id !== start)?.id || start;
            target = data.people.some(p => p.id === vizApp.targetId && p.id !== start) ? vizApp.targetId : fallbackTarget;
        }

        if (start === target) {
            steps.push({
                current: start, edge: null, frontier: [], visited: [start], lca: [], pathEdges: [],
                desc: `${start} compared to itself → Self (0 hops). Pick two different members to trace a path.`,
                trace: [`[SELF] ${start} == ${target} (0 hops)`]
            });
            return steps;
        }

        const q = [start];
        const prev = { [start]: null };
        const visited = new Set([start]);
        const order = [];
        trace.push(`[BFS PATH] Find shortest unweighted path ${start} → ${target}`);
        steps.push({
            current: null, edge: null, frontier: [...q], visited: [], lca: [], pathEdges: [],
            desc: `Enqueue ${start} to find shortest path to ${target}.`,
            trace: [...trace]
        });

        let found = false;
        while (q.length && !found) {
            const curr = q.shift();
            order.push(curr);
            trace.push(`[QUEUE DEQ] ${curr}`);
            if (curr === target) {
                found = true;
                break;
            }
            steps.push({
                current: curr, edge: null, frontier: [...q], visited: [...order], lca: [], pathEdges: [],
                desc: `Dequeue ${curr}, inspect parents, children, and spouses.`,
                trace: [...trace]
            });

            for (const nb of vizAllNeighbors(data, curr)) {
                if (!visited.has(nb)) {
                    visited.add(nb);
                    prev[nb] = curr;
                    q.push(nb);
                    trace.push(`[QUEUE ENQ] ${nb} (prev=${curr})`);
                    if (nb === target) {
                        order.push(nb);
                        found = true;
                        break;
                    }
                }
            }
        }

        if (!found) {
            trace.push(`[RESULT] No connecting path between ${start} and ${target} (Unrelated).`);
            steps.push({
                current: null, edge: null, frontier: [], visited: [...order], lca: [], pathEdges: [],
                desc: `BFS complete: ${start} and ${target} are in separate family clusters (Unrelated).`,
                trace: [...trace]
            });
            return steps;
        }

        const path = [];
        let cur = target;
        while (cur) {
            path.unshift(cur);
            cur = prev[cur];
        }

        const pathEdges = [];
        for (let i = 0; i < path.length - 1; i++) {
            const u = path[i];
            const v = path[i + 1];
            if (data.edges.some(e => e[0] === u && e[1] === v)) pathEdges.push(`${u}->${v}`);
            else if (data.edges.some(e => e[0] === v && e[1] === u)) pathEdges.push(`${v}->${u}`);
            else pathEdges.push(vizEdgeKeySpouse(u, v));
        }

        // Compute real LCA intersection
        const ancA = vizFindAncestorsDist(data, start);
        const ancB = vizFindAncestorsDist(data, target);
        const lcas = [];
        ancA.forEach((dA, id) => {
            if (ancB.has(id)) {
                lcas.push({ id, total: dA + ancB.get(id) });
            }
        });
        lcas.sort((x, y) => x.total - y.total);
        const minTotal = lcas.length > 0 ? lcas[0].total : null;
        const topLcas = minTotal !== null ? lcas.filter(x => x.total === minTotal).map(x => x.id) : [];

        trace.push(`[SHORTEST PATH] ${path.join(' → ')} (${path.length - 1} hops)`);
        if (topLcas.length > 0) {
            trace.push(`[LCA INTERSECTION] Shared Ancestors: ${topLcas.join(', ')}`);
        }
        steps.push({
            current: null, edge: null, frontier: [], visited: path, lca: topLcas, pathEdges,
            desc: `Shortest BFS path (${path.length - 1} hops): ${path.join(' → ')}${topLcas.length ? ` · LCAs: ${topLcas.join(', ')}` : ''}`,
            trace: [...trace]
        });
        return steps;
    }

    // HashMap DJB2 mode
    const keys = vizApp.source === 'demo'
        ? [
            { k: 'P01', name: 'Arthur', b: 12 },
            { k: 'P03', name: 'Julian', b: 14 },
            { k: 'P08', name: 'Marcus', b: 19 },
            { k: 'P14', name: 'Sample Collision', b: 14 }
        ]
        : data.people.slice(0, 10).map(p => ({
            k: p.id,
            name: p.name,
            b: vizDjb2Mod127(p.id)
        }));

    const displayBuckets = Array.from(new Set(keys.map(item => item.b))).slice(0, 6);
    const visibleKeys = keys.filter(item => displayBuckets.includes(item.b));
    const buckets = {};
    const stored = [];

    visibleKeys.forEach(item => {
        const coll = Boolean(buckets[item.b]);
        buckets[item.b] = buckets[item.b] || [];
        buckets[item.b].push(item.k);
        stored.push(`${item.k}→B${item.b}`);
        trace.push(`[DJB2] "${item.k}" % 127 = Bucket ${item.b}${coll ? ' (COLLISION → chained!)' : ''}`);
        steps.push({
            displayBuckets,
            hashBuckets: JSON.parse(JSON.stringify(buckets)),
            activeBucket: item.b,
            activeKey: item.k,
            frontier: [`hash("${item.k}") % 127 = ${item.b}`],
            visited: [...stored],
            desc: coll
                ? `Collision at Bucket ${item.b}! Separate chaining appends ${item.k} to the linked list.`
                : `DJB2 hashes "${item.k}" directly to Bucket ${item.b} in O(1) time.`,
            trace: [...trace]
        });
    });
    return steps;
}

function vizRenderGraphBase(data) {
    const svg = document.getElementById('vizGraphSvg');
    const edgesLayer = document.getElementById('vizEdgesLayer');
    const extraLayer = document.getElementById('vizExtraEdgeLayer');
    const nodesLayer = document.getElementById('vizNodesLayer');
    if (!svg || !edgesLayer || !extraLayer || !nodesLayer) return;

    svg.setAttribute('viewBox', `0 0 ${data.viewW} ${data.viewH}`);
    edgesLayer.innerHTML = '';
    extraLayer.innerHTML = '';
    nodesLayer.innerHTML = '';

    // Spouse dashed edges
    data.spouses.forEach(([aId, bId]) => {
        const a = data.people.find(x => x.id === aId);
        const b = data.people.find(x => x.id === bId);
        if (!a || !b) return;
        const left = a.x <= b.x ? a : b;
        const right = a.x <= b.x ? b : a;
        const x1 = left.x + data.cardW;
        const y1 = left.y + data.cardH / 2;
        const x2 = right.x;
        const y2 = right.y + data.cardH / 2;
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('d', `M ${x1} ${y1} L ${x2} ${y2}`);
        path.setAttribute('class', 'viz-graph-edge viz-spouse-edge');
        path.setAttribute('data-viz-edge', vizEdgeKeySpouse(aId, bId));
        edgesLayer.appendChild(path);
    });

    // Parent -> Child directed edges
    data.edges.forEach(([pId, cId]) => {
        const p = data.people.find(x => x.id === pId);
        const c = data.people.find(x => x.id === cId);
        if (!p || !c) return;
        const x1 = p.x + data.cardW / 2;
        const y1 = p.y + data.cardH;
        const x2 = c.x + data.cardW / 2;
        const y2 = c.y;
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('d', `M ${x1} ${y1} C ${x1} ${y1 + 28}, ${x2} ${y2 - 28}, ${x2} ${y2}`);
        path.setAttribute('class', 'viz-graph-edge');
        path.setAttribute('data-viz-edge', `${pId}->${cId}`);
        path.setAttribute('marker-end', 'url(#viz-arrow)');
        edgesLayer.appendChild(path);
    });

    // Dynamic blocked cycle curve placeholder
    const cycleLine = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    cycleLine.setAttribute('id', 'vizBlockedCyclePath');
    cycleLine.setAttribute('class', 'viz-graph-edge viz-blocked-edge');
    cycleLine.setAttribute('marker-end', 'url(#viz-arrow-active)');
    cycleLine.style.display = 'none';
    extraLayer.appendChild(cycleLine);

    data.people.forEach(p => {
        const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        g.setAttribute('transform', `translate(${p.x}, ${p.y})`);
        g.setAttribute('class', 'viz-graph-node');
        g.setAttribute('data-viz-id', p.id);

        const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        rect.setAttribute('width', String(data.cardW));
        rect.setAttribute('height', String(data.cardH));
        rect.setAttribute('class', 'viz-node-box');

        const idT = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        idT.setAttribute('x', '10');
        idT.setAttribute('y', '18');
        idT.setAttribute('font-size', '11');
        idT.setAttribute('font-family', 'IBM Plex Mono, monospace');
        idT.setAttribute('fill', 'var(--text-muted)');
        idT.textContent = p.id;

        const badgeT = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        badgeT.setAttribute('x', String(data.cardW - 10));
        badgeT.setAttribute('y', '18');
        badgeT.setAttribute('text-anchor', 'end');
        badgeT.setAttribute('font-size', '11');
        badgeT.setAttribute('font-family', 'IBM Plex Mono, monospace');
        badgeT.setAttribute('fill', 'var(--terracotta)');
        badgeT.setAttribute('class', 'viz-order-badge');

        const nameT = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        nameT.setAttribute('x', '10');
        nameT.setAttribute('y', '41');
        nameT.setAttribute('font-size', '13.5');
        nameT.setAttribute('font-weight', '700');
        nameT.setAttribute('fill', 'var(--text-primary)');
        nameT.textContent = truncateString(p.name, 13);

        g.append(rect, idT, badgeT, nameT);
        g.addEventListener('click', () => {
            if (VIZ_MODE_META[vizApp.mode].showStart) {
                vizApp.startId = p.id;
                const sel = document.getElementById('vizStartSelect');
                if (sel) sel.value = p.id;
                vizRebuildAndReset();
            }
        });
        nodesLayer.appendChild(g);
    });
}

function vizRenderHashStage(s) {
    const svg = document.getElementById('vizHashSvg');
    if (!svg) return;
    svg.innerHTML = '';

    const buckets = s.displayBuckets || [12, 14, 19, 25];
    const rowH = 82;
    const viewH = Math.max(410, buckets.length * rowH + 40);
    svg.setAttribute('viewBox', `0 0 680 ${viewH}`);

    buckets.forEach((b, idx) => {
        const y = 26 + idx * rowH;
        const active = s.activeBucket === b;
        const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        rect.setAttribute('x', '24');
        rect.setAttribute('y', String(y));
        rect.setAttribute('width', '130');
        rect.setAttribute('height', '54');
        rect.setAttribute('rx', '6');
        rect.setAttribute('fill', active ? 'var(--terracotta-soft)' : 'var(--bg-recessed)');
        rect.setAttribute('stroke', active ? 'var(--terracotta)' : 'var(--border-ink)');
        rect.setAttribute('stroke-width', active ? '2.4' : '1.5');
        svg.appendChild(rect);

        const lbl = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        lbl.setAttribute('x', '89');
        lbl.setAttribute('y', String(y + 32));
        lbl.setAttribute('text-anchor', 'middle');
        lbl.setAttribute('font-family', 'IBM Plex Mono, monospace');
        lbl.setAttribute('font-size', '13');
        lbl.setAttribute('font-weight', '600');
        lbl.setAttribute('fill', 'var(--text-primary)');
        lbl.textContent = `Bucket [${b}]`;
        svg.appendChild(lbl);

        const list = (s.hashBuckets && s.hashBuckets[b]) || [];
        list.forEach((key, kIdx) => {
            const x = 205 + kIdx * 150;
            const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
            line.setAttribute('x1', kIdx === 0 ? '154' : String(x - 30));
            line.setAttribute('y1', String(y + 27));
            line.setAttribute('x2', String(x));
            line.setAttribute('y2', String(y + 27));
            line.setAttribute('stroke', 'var(--text-primary)');
            line.setAttribute('stroke-width', '1.8');
            svg.appendChild(line);

            const nRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
            nRect.setAttribute('x', String(x));
            nRect.setAttribute('y', String(y + 4));
            nRect.setAttribute('width', '120');
            nRect.setAttribute('height', '46');
            nRect.setAttribute('rx', '6');
            nRect.setAttribute('fill', key === s.activeKey ? 'var(--cobalt-soft)' : 'var(--bg-paper)');
            nRect.setAttribute('stroke', 'var(--border-ink)');
            nRect.setAttribute('stroke-width', '1.5');
            svg.appendChild(nRect);

            const nText = document.createElementNS('http://www.w3.org/2000/svg', 'text');
            nText.setAttribute('x', String(x + 60));
            nText.setAttribute('y', String(y + 32));
            nText.setAttribute('text-anchor', 'middle');
            nText.setAttribute('font-family', 'IBM Plex Mono, monospace');
            nText.setAttribute('font-size', '12.5');
            nText.setAttribute('font-weight', '600');
            nText.setAttribute('fill', 'var(--text-primary)');
            nText.textContent = `${key} → Vertex*`;
            svg.appendChild(nText);
        });
    });
}

function vizRenderStep() {
    const s = vizApp.steps[vizApp.stepIdx];
    if (!s) return;

    const counterEl = document.getElementById('vizStepCounter');
    const descEl = document.getElementById('vizStepDesc');
    if (counterEl) counterEl.textContent = `Step ${vizApp.stepIdx + 1} / ${vizApp.steps.length}`;
    if (descEl) descEl.textContent = s.desc;

    const isHash = vizApp.mode === 'hashmap';
    const gSvg = document.getElementById('vizGraphSvg');
    const hSvg = document.getElementById('vizHashSvg');
    const legBox = document.getElementById('vizLegendBox');
    if (gSvg) gSvg.style.display = isHash ? 'none' : 'block';
    if (hSvg) hSvg.style.display = isHash ? 'block' : 'none';
    if (legBox) legBox.style.display = isHash ? 'none' : 'flex';

    if (isHash) {
        vizRenderHashStage(s);
    } else {
        const cycleEl = document.getElementById('vizBlockedCyclePath');
        if (cycleEl) {
            if (s.blockedPair && vizApp.data) {
                const fromN = vizApp.data.people.find(p => p.id === s.blockedPair[0]);
                const toN = vizApp.data.people.find(p => p.id === s.blockedPair[1]);
                if (fromN && toN) {
                    const x1 = fromN.x;
                    const y1 = fromN.y + vizApp.data.cardH / 2;
                    const x2 = toN.x - 4;
                    const y2 = toN.y + vizApp.data.cardH / 2;
                    const ctrlX = Math.max(8, Math.min(x1, x2) - 58);
                    cycleEl.setAttribute('d', `M ${x1} ${y1} C ${ctrlX} ${y1 - 30}, ${ctrlX} ${y2 + 30}, ${x2} ${y2}`);
                    cycleEl.style.display = 'block';
                } else {
                    cycleEl.style.display = 'none';
                }
            } else {
                cycleEl.style.display = 'none';
            }
        }

        document.querySelectorAll('#vizGraphSvg .viz-graph-edge:not(.viz-blocked-edge)').forEach(el => {
            const edgeName = el.getAttribute('data-viz-edge');
            const isSpouse = el.classList.contains('viz-spouse-edge');
            const active = edgeName === s.edge;
            const isPath = Boolean(s.pathEdges && s.pathEdges.includes(edgeName));
            el.classList.toggle('viz-active-edge', active);
            el.classList.toggle('viz-path-edge', isPath);
            if (!isSpouse) {
                el.setAttribute('marker-end', isPath ? 'url(#viz-arrow-path)' : (active ? 'url(#viz-arrow-active)' : 'url(#viz-arrow)'));
            }
        });

        document.querySelectorAll('#vizGraphSvg .viz-graph-node').forEach(g => {
            const id = g.getAttribute('data-viz-id');
            g.classList.remove('state-current', 'state-frontier', 'state-visited', 'state-lca');
            const visIdx = s.visited.findIndex(v => v === id || v.startsWith(id + '('));
            const badge = g.querySelector('.viz-order-badge');
            if (badge) badge.textContent = visIdx >= 0 ? `#${visIdx + 1}` : '';

            if (s.lca && s.lca.includes(id)) {
                g.classList.add('state-lca');
                if (badge) badge.textContent = 'LCA';
            } else if (id === s.current) {
                g.classList.add('state-current');
            } else if (visIdx >= 0) {
                g.classList.add('state-visited');
            } else if (s.frontier.includes(id)) {
                g.classList.add('state-frontier');
            }
        });
    }

    const meta = VIZ_MODE_META[vizApp.mode];
    const fBox = document.getElementById('vizFrontierItems');
    const fCount = document.getElementById('vizFrontierCount');
    if (fBox) {
        fBox.className = `viz-ds-items ${meta.stackMode ? 'stack-mode' : ''}`;
        fBox.innerHTML = s.frontier.length
            ? s.frontier.map(x => `<span class="viz-ds-chip">${escapeHtml(x)}</span>`).join('')
            : '<span style="font-size:12px;color:var(--text-muted);">Empty</span>';
    }
    if (fCount) fCount.textContent = `${s.frontier.length} item(s)`;

    const vBox = document.getElementById('vizVisitedItems');
    const vCount = document.getElementById('vizVisitedCount');
    if (vBox) {
        vBox.innerHTML = s.visited.length
            ? s.visited.map(x => `<span class="viz-ds-chip visited-chip">${escapeHtml(x)}</span>`).join('')
            : '<span style="font-size:12px;color:var(--text-muted);">None yet</span>';
    }
    if (vCount) vCount.textContent = `${s.visited.length} item(s)`;

    const log = document.getElementById('vizTraceLog');
    if (log) {
        log.innerHTML = s.trace.map((line, i) =>
            `<div class="${i === s.trace.length - 1 ? 'viz-trace-line is-now' : 'viz-trace-line'}">${escapeHtml(line)}</div>`
        ).join('');
        log.scrollTop = log.scrollHeight;
    }

    const prevBtn = document.getElementById('vizPrevBtn');
    const nextBtn = document.getElementById('vizNextBtn');
    if (prevBtn) prevBtn.disabled = vizApp.stepIdx === 0;
    if (nextBtn) nextBtn.disabled = vizApp.stepIdx >= vizApp.steps.length - 1;
}

function stopVizPlay() {
    if (vizApp.timer) {
        clearInterval(vizApp.timer);
        vizApp.timer = null;
    }
    const playBtn = document.getElementById('vizPlayBtn');
    if (playBtn) playBtn.textContent = 'Play';
}

function toggleVizPlay() {
    if (vizApp.timer) {
        stopVizPlay();
        return;
    }
    if (vizApp.stepIdx >= vizApp.steps.length - 1) vizApp.stepIdx = 0;
    const playBtn = document.getElementById('vizPlayBtn');
    if (playBtn) playBtn.textContent = 'Pause';
    vizApp.timer = setInterval(() => {
        if (vizApp.stepIdx < vizApp.steps.length - 1) {
            vizApp.stepIdx++;
            vizRenderStep();
        } else {
            stopVizPlay();
        }
    }, vizApp.speed);
}

function vizPopulateNodeSelectors(data) {
    const startSel = document.getElementById('vizStartSelect');
    const targetSel = document.getElementById('vizTargetSelect');
    if (!startSel || !targetSel) return;

    const opts = data.people.map(p => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.id)} (${escapeHtml(p.name)})</option>`).join('');
    startSel.innerHTML = opts;
    targetSel.innerHTML = opts;

    if (data.people.length > 0) {
        if (!data.people.some(p => p.id === vizApp.startId)) {
            vizApp.startId = (vizApp.source === 'live' && data.people.some(p => p.id === 'P08')) ? 'P08' : data.people[0].id;
        }
        startSel.value = vizApp.startId;

        if (!data.people.some(p => p.id === vizApp.targetId && p.id !== vizApp.startId)) {
            const alt = data.people.find(p => p.id === 'P10' && p.id !== vizApp.startId)
                || data.people.find(p => p.id !== vizApp.startId)
                || data.people[0];
            vizApp.targetId = alt.id;
        }
        targetSel.value = vizApp.targetId;
    }
}

function vizRebuildAndReset() {
    stopVizPlay();
    const data = vizBuildDataset();
    vizApp.data = data;
    vizPopulateNodeSelectors(data);
    vizRenderGraphBase(data);

    const meta = VIZ_MODE_META[vizApp.mode];
    const showTarget = vizApp.mode === 'kinship' && vizApp.source === 'live';
    const showStart = meta.showStart || showTarget;

    const elTitle = document.getElementById('vizDsPanelTitle');
    const elBadge = document.getElementById('vizComplexityBadge');
    const elFunc = document.getElementById('vizUsecaseFunc');
    const elText = document.getElementById('vizUsecaseText');
    const elFLabel = document.getElementById('vizFrontierLabel');
    const elVLabel = document.getElementById('vizVisitedLabel');
    const elStartWrap = document.getElementById('vizStartWrap');
    const elTargetWrap = document.getElementById('vizTargetWrap');
    const elStageTitle = document.getElementById('vizStageTitle');

    if (elTitle) elTitle.textContent = meta.title;
    if (elBadge) elBadge.textContent = meta.badge;
    if (elFunc) elFunc.textContent = meta.func;
    if (elText) elText.textContent = meta.use;
    if (elFLabel) elFLabel.textContent = meta.fLabel;
    if (elVLabel) elVLabel.textContent = meta.vLabel;
    if (elStartWrap) elStartWrap.style.display = showStart ? 'inline-flex' : 'none';
    if (elTargetWrap) elTargetWrap.style.display = showTarget ? 'inline-flex' : 'none';
    if (elStageTitle) {
        elStageTitle.textContent = vizApp.mode === 'hashmap'
            ? 'DJB2 Bucket Array & Chaining Stage'
            : (vizApp.source === 'live' ? 'Live KinGraph Family DAG Stage' : 'Demo Family DAG Stage (10 Nodes)');
    }

    vizApp.steps = vizBuildSteps(data);
    vizApp.stepIdx = 0;
    vizRenderStep();
}

function vizRefreshOnShow() {
    if (!vizApp.initialized) return;
    if (vizApp.source === 'live') {
        vizRebuildAndReset();
    } else {
        vizRenderStep();
    }
}

function vizOnLiveDataUpdated() {
    if (!vizApp.initialized) return;
    if (vizApp.source === 'live') {
        vizRebuildAndReset();
    }
}

function initVisualizer() {
    if (vizApp.initialized) return;
    if (!document.getElementById('tab-visualizer')) return;

    document.querySelectorAll('#vizAlgoTabs .viz-algo-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('#vizAlgoTabs .viz-algo-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            vizApp.mode = btn.dataset.vizMode;
            vizRebuildAndReset();
        });
    });

    const playBtn = document.getElementById('vizPlayBtn');
    const prevBtn = document.getElementById('vizPrevBtn');
    const nextBtn = document.getElementById('vizNextBtn');
    const resetBtn = document.getElementById('vizResetBtn');
    const sourceSel = document.getElementById('vizSourceSelect');
    const startSel = document.getElementById('vizStartSelect');
    const targetSel = document.getElementById('vizTargetSelect');
    const speedRange = document.getElementById('vizSpeedRange');

    if (playBtn) playBtn.addEventListener('click', toggleVizPlay);
    if (prevBtn) prevBtn.addEventListener('click', () => { stopVizPlay(); if (vizApp.stepIdx > 0) { vizApp.stepIdx--; vizRenderStep(); } });
    if (nextBtn) nextBtn.addEventListener('click', () => { stopVizPlay(); if (vizApp.stepIdx < vizApp.steps.length - 1) { vizApp.stepIdx++; vizRenderStep(); } });
    if (resetBtn) resetBtn.addEventListener('click', vizRebuildAndReset);

    if (sourceSel) {
        sourceSel.addEventListener('change', e => {
            vizApp.source = e.target.value;
            vizRebuildAndReset();
        });
    }
    if (startSel) {
        startSel.addEventListener('change', e => {
            vizApp.startId = e.target.value;
            vizRebuildAndReset();
        });
    }
    if (targetSel) {
        targetSel.addEventListener('change', e => {
            vizApp.targetId = e.target.value;
            vizRebuildAndReset();
        });
    }
    if (speedRange) {
        speedRange.addEventListener('input', e => {
            vizApp.speed = 1750 - parseInt(e.target.value, 10);
            if (vizApp.timer) { stopVizPlay(); toggleVizPlay(); }
        });
    }

    vizApp.initialized = true;
    vizRebuildAndReset();
}

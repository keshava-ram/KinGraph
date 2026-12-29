<div align="center">

<img src="KinGraph/frontend/favicon.svg" alt="KinGraph Logo" width="76" height="76"/>

# KinGraph

### *Map your family, not just a tree.*

A full-stack family graph & kinship analysis studio powered from scratch by **hand-written C data structures & algorithms**, a **custom C HTTP server**, and an **Archival Plotter web UI**.

![C](https://img.shields.io/badge/Backend-C99%2FC11-c84b31?style=for-the-badge&logo=c&logoColor=white)
![DSA](https://img.shields.io/badge/DSA-Graph%20%7C%20HashMap%20%7C%20BFS%20%7C%20DFS-245580?style=for-the-badge)
![Tests](https://img.shields.io/badge/Automated%20Tests-114%20Passing-2a6f4e?style=for-the-badge)
![Dependencies](https://img.shields.io/badge/Runtime%20Deps-Zero-c2841b?style=for-the-badge)

[Quick Start](#quick-start) • [Screenshots](#screenshots) • [Why a Graph?](#why-a-graph-and-not-a-plain-tree) • [Under the Hood (DSA)](#under-the-hood-c-data-structures--algorithms) • [API](#http-rest-api)

</div>

---

## Wait, why build a family *graph* in C?

Most family tree apps pretend every person only ever connects cleanly downwards like a textbook binary tree. Real families don't play by those rules:

- **Everyone has two parents** — a strict tree only lets a child point to one parent without duplicating nodes.
- **People remarry, blend families, or marry across branches** — partner bonds sit *sideways*, not up or down a generation.
- **Time-travel bugs happen if you aren't careful** — you shouldn't accidentally be able to make a grandchild the biological parent of their own grandparent.

**KinGraph** treats your family as a **Directed Acyclic Graph (DAG) for lineage + an undirected spouse layer**, implemented by hand in pure **C** (no C++, no STL, no Python backend, no SQL database) and served straight to the browser over raw sockets.

---

## Screenshots

<p align="center">
  <img src="docs/screenshots/overview.png" alt="KinGraph Overview Hero & Sample Graph" width="100%"/>
</p>

| Interactive Tree Studio (Light Mode) | Kinship Explorer & LCA Finder |
|---|---|
| ![Tree Studio](docs/screenshots/tree-studio.png) | ![Kinship Explorer](docs/screenshots/kinship-explorer.png) |

<p align="center">
  <img src="docs/screenshots/visualizer-dark.png" alt="KinGraph Animated Algorithm Visualizer in Dark Mode" width="100%"/>
  <br>
  <em>Tab 6: Step-by-step animated Algorithm &amp; HashMap Visualizer (Dark Mode)</em>
</p>

---

## What You Can Do With It

1. **Overview (`#tab-home`)** — Interactive mini family preview where clicking any card jumps straight into Tree Studio with a smooth camera glide.
2. **Dashboard (`#tab-dashboard`)** — Live vertex/edge counts, generation depth, **Family Clusters** strip (undirected BFS connected components — run multiple unrelated families side by side), searchable roster, flat-file persistence controls (**Save to Disk**, **Reload Files**, **Reset Sample**, **Start Blank**), and live **DJB2 Hash Table telemetry** (bucket capacity, collisions, max chain length, load factor).
3. **Tree Studio (`#tab-tree`)** — Interactive SVG plotter canvas with drag-pan, wheel-zoom, auto-fit camera glide, a **Cluster Filter** dropdown, `3px` generation color accents, dashed borders for historical/deceased records, one-click **Export SVG** (`kingraph-tree.svg` with theme styles inlined), and an Inspector panel to trace **Ancestors (Iterative DFS)**, **Descendants (Queue BFS)**, edit details, or unlink relationships. Plus a **`+ Unknown Parent`** (`UNK-XX`) shortcut in the modals when someone's lineage isn't fully known yet.
4. **Kinship Explorer (`#tab-explorer`)** — Pick any two people to get their exact kinship label (from *Parent*, *Sibling*, and *Half-Sibling* to *Great-Grandparent/Child*, *First Cousin Once Removed*, *Second Cousin*, and symmetric *In-laws*), degrees of separation, **Shortest Unweighted BFS Path**, and sorted shared **Lowest Common Ancestors (LCA)**.
5. **DSA Architecture (`#tab-dsa`)** — Live **C Traversal Trace Inspector** showing the exact `Stack` / `Queue` push/pop/enqueue/dequeue logs emitted by the C backend for your latest query.
6. **Visualizer (`#tab-visualizer`)** — An independent, step-by-step animated sandbox with **Play / Pause / Step Back / Step Next**, speed slider, and a **Demo Sample (10 Nodes) / Live Family Graph** toggle across all 6 core algorithms (including live DJB2 `% 127` collision chaining).

---

## Why a Graph (and not a plain tree)?

| Challenge | Naive Tree | KinGraph's Model |
|---|---|---|
| **Two parents per child** | Needs node duplication or awkward hacks | Each `GraphVertex` is allocated once; `parents` & `children` adjacency lists support 2-parent convergence cleanly |
| **Marriage / partnership** | Confuses parent-child hierarchy | Stored in a separate bidirectional `spouses` adjacency list so generations stay aligned |
| **Ancestral loops** | Easy to break into infinite recursion | BFS/DFS reachability check runs before adding any parent-child edge (`algo_detect_cycle` / `is_reachable_parent_to_child`) |
| **Multiple families** | Forced into one single root | Naturally handles a **Forest** of disconnected family clusters (`GET /api/components`), lets you filter them in Tree Studio, and merges two clusters automatically if their members marry |
| **Incomplete history** | Breaks if you don't know a parent | One-click **`+ Unknown Parent`** (`UNK-XX`) placeholders let siblings stay connected, and 1-known-parent siblings aren't falsely flagged as *Half-Siblings* |

---

## Under the Hood: C Data Structures & Algorithms

Everything lives in [`KinGraph/backend/`](KinGraph/backend) and is written manually from scratch:

| Component | Files | What It Does | Complexity |
|---|---|---|---|
| **Adjacency List Graph** | `graph.h`, `graph.c` | Stores each `Person` once in a `GraphVertex` with separate `children`, `parents`, and `spouses` linked lists | $O(V + E)$ space |
| **Chained Hash Table** | `hashmap.h`, `hashmap.c` | `DJB2` string hashing (`hash * 33 + c`) across `127` buckets with linked-list collision chaining for ID → `GraphVertex*` lookup | $O(1)$ avg lookup |
| **Dynamic FIFO Queue** | `queue.h`, `queue.c` | Linked-list queue powering BFS generation leveling, descendant exploration, and shortest kinship paths | $O(1)$ enqueue/dequeue |
| **Dynamic LIFO Stack** | `stack.h`, `stack.c` | Linked-list stack powering iterative DFS ancestry tracing & cycle checks without recursion overflow | $O(1)$ push/pop |
| **Graph & Kinship Engine** | `algorithms.h`, `algorithms.c` | BFS generation ranking, connected-component clusters, iterative DFS ancestors, BFS descendants, shortest path, sorted LCA intersection, and symmetric kinship classifiers | $O(V + E)$ traversal |
| **Integrity & Guardrails** | `person.c`, `graph.c` | Auto-uppercases IDs (`p01` → `P01`), enforces max 2 parents, blocks ancestor/sibling/co-parent/marriage-before-parents loops, validates `1000..2030` lifespans & delimiters, and cascades deletes cleanly | $O(V + E)$ check |
| **HTTP Server & Persistence** | `server.c`, `storage.c`, `main.c` | Multi-threaded HTTP/JSON server (`pthread` + `pthread_mutex_t`, POSIX + Winsock2) with read timeouts, traversal protection, `413` size guards, and atomic `.dat` save/load | $O(V + E)$ save/load |

---

## Quick Start

### macOS / Linux (Clang or GCC + `make`)

```bash
# 1. Clone the repo
git clone https://github.com/keshava-ram/KinGraph.git
cd KinGraph

# 2. Run all 114 automated C DSA & edge-case tests
make test

# 3. Build and start the server (or use `make CC=gcc run` for GCC)
make run
```

Then open **`http://localhost:8080`** in your browser.

---

### Windows (MSYS2 / MinGW-w64 `gcc`)

`server.c` includes built-in `#ifdef _WIN32` Winsock2 support (`-lws2_32`), so it runs natively on Windows too:

```powershell
cd KinGraph

# 1. Compile and run the 114-test C suite
gcc -Wall -Wextra -O2 -pthread -Ibackend backend/person.c backend/hashmap.c backend/queue.c backend/stack.c backend/graph.c backend/algorithms.c backend/storage.c backend/cJSON.c backend/test_dsa.c -o kingraph_test.exe
.\kingraph_test.exe

# 2. Compile and start the C HTTP server
gcc -Wall -Wextra -O2 -pthread -Ibackend backend/person.c backend/hashmap.c backend/queue.c backend/stack.c backend/graph.c backend/algorithms.c backend/storage.c backend/cJSON.c backend/server.c backend/main.c -o kingraph_server.exe -lws2_32
.\kingraph_server.exe --port 8080 --web-root frontend
```

Open **`http://localhost:8080`** in your browser! *(Tip: Pass `--port 8081` if `8080` is already busy.)*

---

## HTTP REST API

| Endpoint | Method | Purpose |
|---|---|---|
| `/api/stats` | `GET` | Graph counts, generation depth, and live C `HashMap` telemetry |
| `/api/family` | `GET` | Complete graph (`people`, `parent_child_edges`, `spouse_edges`) |
| `/api/generations` | `GET` | BFS generation-by-generation breakdown |
| `/api/person?id=...` | `GET` | Full profile + parents, children, and spouses for one person |
| `/api/person` | `POST` / `PUT` | Create (with atomic rollback on failed links) or update a member |
| `/api/person?id=...` | `DELETE` | Cascade-remove a member and clean up all connected edges |
| `/api/relationship` | `POST` / `DELETE` | Connect or unlink `parent_child` (with cycle & timeline checks) or `spouse` |
| `/api/ancestors?id=...` | `GET` | Ancestors list + live iterative DFS `Stack` trace |
| `/api/descendants?id=...` | `GET` | Descendants list + live BFS `Queue` trace |
| `/api/relationship?a=&b=` | `GET` | Kinship verdict, degrees, shortest BFS path, and shared LCAs |
| `/api/components` | `GET` | Undirected BFS breakdown of disconnected family clusters |
| `/api/save` · `/api/load` · `/api/reset` · `/api/clear` | `POST` | Atomic save/reload to `.dat` files, reset sample dynasty, or clear graph to start blank |

**Quick `curl` check:**
```bash
curl -s "http://localhost:8080/api/relationship?a=P08&b=P10"
```

---

## Repository Structure

```text
KinGraph/
├── Makefile                    # Wrapper Makefile delegating to KinGraph/
├── README.md                   # You are here!
├── docs/
│   └── screenshots/            # UI screenshots shown above
└── KinGraph/
    ├── Makefile                # Core C build/test/run/clean targets
    ├── backend/
    │   ├── main.c              # CLI entry point & signal handling
    │   ├── person.c / .h       # Person struct, validation, JSON serialization
    │   ├── hashmap.c / .h      # DJB2 chained hash table
    │   ├── queue.c / .h        # Dynamic FIFO queue (BFS)
    │   ├── stack.c / .h        # Dynamic LIFO stack (DFS)
    │   ├── graph.c / .h        # Adjacency-list FamilyGraph & cycle/timeline guards
    │   ├── algorithms.c / .h   # Generations, ancestors, descendants, LCA, kinship
    │   ├── storage.c / .h      # Pipe-delimited flat-file persistence
    │   ├── server.c / .h       # Multi-threaded C HTTP server (POSIX + Winsock2)
    │   ├── cJSON.c / .h        # Lightweight C JSON parser/serializer (Dave Gamble)
    │   ├── test_dsa.c          # 114-test automated C unit & integration suite
    │   └── data/               # people.dat & relationships.dat
    └── frontend/
        ├── favicon.svg         # KinGraph graph-node logo & browser tab icon
        ├── index.html          # 6-tab Archival Plotter UI
        ├── style.css           # Light & dark theme design system + Visualizer styles
        └── script.js           # SVG Tree Studio, camera glide, SVG export & Visualizer
```

---

<div align="center">
  Built with pure C, pointers, and graph theory.
</div>

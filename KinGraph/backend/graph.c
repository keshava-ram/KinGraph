#include "graph.h"
#include "queue.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* Forward declaration of reachable check implemented below */
static bool is_reachable_parent_to_child(const FamilyGraph *graph, const char *src_id, const char *dest_id);

static Edge* edge_create(const char *target_id, GraphVertex *target) {
    Edge *e = (Edge*)malloc(sizeof(Edge));
    if (!e) return NULL;
    strncpy(e->target_id, target_id, MAX_ID_LEN - 1);
    e->target_id[MAX_ID_LEN - 1] = '\0';
    e->target = target;
    e->next = NULL;
    return e;
}

static void edge_list_free(Edge *head) {
    Edge *curr = head;
    while (curr) {
        Edge *next = curr->next;
        free(curr);
        curr = next;
    }
}

static bool edge_list_remove(Edge **head_ref, const char *target_id) {
    if (!head_ref || !*head_ref) return false;

    Edge *curr = *head_ref;
    Edge *prev = NULL;

    while (curr) {
        if (strcmp(curr->target_id, target_id) == 0) {
            if (prev) {
                prev->next = curr->next;
            } else {
                *head_ref = curr->next;
            }
            free(curr);
            return true;
        }
        prev = curr;
        curr = curr->next;
    }
    return false;
}

static bool edge_list_contains(const Edge *head, const char *target_id) {
    const Edge *curr = head;
    while (curr) {
        if (strcmp(curr->target_id, target_id) == 0) {
            return true;
        }
        curr = curr->next;
    }
    return false;
}

FamilyGraph* graph_create(void) {
    FamilyGraph *g = (FamilyGraph*)malloc(sizeof(FamilyGraph));
    if (!g) return NULL;

    g->vertices_head = NULL;
    g->vertex_map = hashmap_create(127);
    g->vertex_count = 0;
    g->edge_count_parent_child = 0;
    g->edge_count_spouse = 0;
    return g;
}

void graph_destroy(FamilyGraph *graph) {
    if (!graph) return;

    GraphVertex *curr = graph->vertices_head;
    while (curr) {
        GraphVertex *next = curr->next;
        if (curr->person) {
            person_free(curr->person);
        }
        edge_list_free(curr->children);
        edge_list_free(curr->parents);
        edge_list_free(curr->spouses);
        free(curr);
        curr = next;
    }

    if (graph->vertex_map) {
        hashmap_destroy(graph->vertex_map, false);
    }
    free(graph);
}

bool graph_add_person(FamilyGraph *graph, Person *person, char *err_msg, size_t err_len) {
    if (!graph || !person) {
        if (err_msg) snprintf(err_msg, err_len, "Invalid parameters.");
        return false;
    }

    // Normalize ID to uppercase before lookup/insert
    person_normalize_id(person->id, person->id, MAX_ID_LEN);

    // Check duplicate ID
    if (hashmap_contains(graph->vertex_map, person->id)) {
        if (err_msg) snprintf(err_msg, err_len, "Person with ID '%s' already exists in the graph.", person->id);
        return false;
    }

    GraphVertex *v = (GraphVertex*)malloc(sizeof(GraphVertex));
    if (!v) {
        if (err_msg) snprintf(err_msg, err_len, "Memory allocation failure for vertex.");
        return false;
    }

    v->person = person;
    v->children = NULL;
    v->parents = NULL;
    v->spouses = NULL;
    v->in_degree = 0;
    v->out_degree = 0;

    // Add to vertex list
    v->next = graph->vertices_head;
    graph->vertices_head = v;
    graph->vertex_count++;

    // Add to hash table
    hashmap_put(graph->vertex_map, person->id, v);

    return true;
}

GraphVertex* graph_get_vertex(const FamilyGraph *graph, const char *person_id) {
    if (!graph || !person_id) return NULL;
    char norm_id[MAX_ID_LEN];
    person_normalize_id(person_id, norm_id, sizeof(norm_id));
    return (GraphVertex*)hashmap_get(graph->vertex_map, norm_id);
}

Person* graph_get_person(const FamilyGraph *graph, const char *person_id) {
    GraphVertex *v = graph_get_vertex(graph, person_id);
    return v ? v->person : NULL;
}

bool graph_update_person(FamilyGraph *graph, const Person *updated, char *err_msg, size_t err_len) {
    if (!graph || !updated) {
        if (err_msg) snprintf(err_msg, err_len, "Invalid parameters.");
        return false;
    }

    GraphVertex *v = graph_get_vertex(graph, updated->id);
    if (!v || !v->person) {
        if (err_msg) snprintf(err_msg, err_len, "Person with ID '%s' not found.", updated->id);
        return false;
    }

    // Update mutable fields (ID remains immutable key)
    Person candidate = *v->person;
    strncpy(candidate.name, updated->name, MAX_NAME_LEN - 1);
    candidate.name[MAX_NAME_LEN - 1] = '\0';
    strncpy(candidate.gender, (strlen(updated->gender) > 0) ? updated->gender : "Unknown", MAX_GENDER_LEN - 1);
    candidate.gender[MAX_GENDER_LEN - 1] = '\0';
    candidate.birth_year = updated->birth_year;
    candidate.death_year = updated->death_year;
    candidate.is_living = (updated->death_year > 0) ? 0 : updated->is_living;
    strncpy(candidate.bio, updated->bio, MAX_BIO_LEN - 1);
    candidate.bio[MAX_BIO_LEN - 1] = '\0';

    if (!person_validate(&candidate, err_msg, err_len)) {
        return false;
    }

    // Validate timeline consistency against existing parents
    Edge *p_edge = v->parents;
    while (p_edge) {
        GraphVertex *pv = p_edge->target;
        if (pv && pv->person) {
            if (pv->person->birth_year > 0 && candidate.birth_year > 0 &&
                pv->person->birth_year >= candidate.birth_year) {
                if (err_msg) snprintf(err_msg, err_len,
                    "Birth year (%d) cannot be on or before parent '%s' (%d).",
                    candidate.birth_year, pv->person->name, pv->person->birth_year);
                return false;
            }
            if (pv->person->death_year > 0 && candidate.birth_year > 0 &&
                candidate.birth_year > pv->person->death_year + 1) {
                if (err_msg) snprintf(err_msg, err_len,
                    "Birth year (%d) cannot be after parent '%s' died (%d).",
                    candidate.birth_year, pv->person->name, pv->person->death_year);
                return false;
            }
        }
        p_edge = p_edge->next;
    }

    // Validate timeline consistency against existing children
    Edge *c_edge = v->children;
    while (c_edge) {
        GraphVertex *cv = c_edge->target;
        if (cv && cv->person) {
            if (candidate.birth_year > 0 && cv->person->birth_year > 0 &&
                candidate.birth_year >= cv->person->birth_year) {
                if (err_msg) snprintf(err_msg, err_len,
                    "Birth year (%d) cannot be on or after child '%s' (%d).",
                    candidate.birth_year, cv->person->name, cv->person->birth_year);
                return false;
            }
            if (candidate.death_year > 0 && cv->person->birth_year > 0 &&
                cv->person->birth_year > candidate.death_year + 1) {
                if (err_msg) snprintf(err_msg, err_len,
                    "Death year (%d) cannot precede child '%s' birth (%d).",
                    candidate.death_year, cv->person->name, cv->person->birth_year);
                return false;
            }
        }
        c_edge = c_edge->next;
    }

    // Validate timeline overlap against existing spouses
    Edge *s_edge = v->spouses;
    while (s_edge) {
        GraphVertex *sv = s_edge->target;
        if (sv && sv->person) {
            if (candidate.birth_year > 0 && sv->person->death_year > 0 &&
                candidate.birth_year > sv->person->death_year) {
                if (err_msg) snprintf(err_msg, err_len,
                    "Birth year (%d) cannot be after spouse '%s' died (%d).",
                    candidate.birth_year, sv->person->name, sv->person->death_year);
                return false;
            }
            if (candidate.death_year > 0 && sv->person->birth_year > 0 &&
                sv->person->birth_year > candidate.death_year) {
                if (err_msg) snprintf(err_msg, err_len,
                    "Death year (%d) cannot be before spouse '%s' was born (%d).",
                    candidate.death_year, sv->person->name, sv->person->birth_year);
                return false;
            }
        }
        s_edge = s_edge->next;
    }

    *v->person = candidate;
    return true;
}

bool graph_remove_person(FamilyGraph *graph, const char *person_id, char *err_msg, size_t err_len) {
    if (!graph || !person_id) {
        if (err_msg) snprintf(err_msg, err_len, "Invalid parameters.");
        return false;
    }

    char norm_id[MAX_ID_LEN];
    person_normalize_id(person_id, norm_id, sizeof(norm_id));

    GraphVertex *target_v = graph_get_vertex(graph, norm_id);
    if (!target_v) {
        if (err_msg) snprintf(err_msg, err_len, "Person with ID '%s' not found in graph.", norm_id);
        return false;
    }

    // 1. Remove references to this person from all their parents' children lists
    Edge *p_edge = target_v->parents;
    while (p_edge) {
        GraphVertex *parent_v = p_edge->target;
        if (parent_v) {
            if (edge_list_remove(&parent_v->children, norm_id)) {
                parent_v->out_degree--;
                if (graph->edge_count_parent_child > 0) graph->edge_count_parent_child--;
            }
        }
        p_edge = p_edge->next;
    }

    // 2. Remove references to this person from all their children's parents lists
    Edge *c_edge = target_v->children;
    while (c_edge) {
        GraphVertex *child_v = c_edge->target;
        if (child_v) {
            if (edge_list_remove(&child_v->parents, norm_id)) {
                child_v->in_degree--;
                if (graph->edge_count_parent_child > 0) graph->edge_count_parent_child--;
            }
        }
        c_edge = c_edge->next;
    }

    // 3. Remove spouse connections from mutual spouses
    Edge *sp_edge = target_v->spouses;
    while (sp_edge) {
        GraphVertex *sp_v = sp_edge->target;
        if (sp_v) {
            if (edge_list_remove(&sp_v->spouses, norm_id)) {
                if (graph->edge_count_spouse > 0) graph->edge_count_spouse--;
            }
        }
        sp_edge = sp_edge->next;
    }

    // 4. Remove from vertices_head linked list
    GraphVertex *curr = graph->vertices_head;
    GraphVertex *prev = NULL;
    while (curr) {
        if (curr == target_v) {
            if (prev) {
                prev->next = curr->next;
            } else {
                graph->vertices_head = curr->next;
            }
            break;
        }
        prev = curr;
        curr = curr->next;
    }

    // 5. Remove from hash table
    hashmap_remove(graph->vertex_map, norm_id);

    // 6. Free memory for the vertex and edges
    edge_list_free(target_v->children);
    edge_list_free(target_v->parents);
    edge_list_free(target_v->spouses);
    if (target_v->person) {
        person_free(target_v->person);
    }
    free(target_v);

    graph->vertex_count--;
    return true;
}

/**
 * Checks whether two vertices share at least one recorded biological parent.
 */
static bool share_parent(const GraphVertex *va, const GraphVertex *vb) {
    if (!va || !vb) return false;
    Edge *pa = va->parents;
    while (pa) {
        if (edge_list_contains(vb->parents, pa->target_id)) {
            return true;
        }
        pa = pa->next;
    }
    return false;
}

/**
 * Checks whether two vertices share at least one common child (co-parents).
 */
static bool share_child(const GraphVertex *va, const GraphVertex *vb) {
    if (!va || !vb) return false;
    Edge *ca = va->children;
    while (ca) {
        if (edge_list_contains(vb->children, ca->target_id)) {
            return true;
        }
        ca = ca->next;
    }
    return false;
}

/**
 * Checks reachability along directed parent-to-child edges using an iterative queue (BFS).
 * Returns true if dest_id is reachable from src_id (i.e. dest_id is a descendant of src_id).
 */
static bool is_reachable_parent_to_child(const FamilyGraph *graph, const char *src_id, const char *dest_id) {
    if (!graph || !src_id || !dest_id) return false;
    if (strcmp(src_id, dest_id) == 0) return true;

    HashMap *visited = hashmap_create(64);
    Queue *q = queue_create();
    if (!visited || !q) {
        if (visited) hashmap_destroy(visited, false);
        if (q) queue_destroy(q, false);
        return false;
    }

    GraphVertex *src_v = graph_get_vertex(graph, src_id);
    if (!src_v) {
        queue_destroy(q, false);
        hashmap_destroy(visited, false);
        return false;
    }

    queue_enqueue(q, src_v);
    hashmap_put(visited, src_id, (void*)1);

    bool reachable = false;

    while (!queue_is_empty(q)) {
        GraphVertex *curr = (GraphVertex*)queue_dequeue(q);
        if (!curr || !curr->person) continue;
        if (strcmp(curr->person->id, dest_id) == 0) {
            reachable = true;
            break;
        }

        Edge *e = curr->children;
        while (e) {
            if (!hashmap_contains(visited, e->target_id)) {
                hashmap_put(visited, e->target_id, (void*)1);
                if (e->target) {
                    queue_enqueue(q, e->target);
                }
            }
            e = e->next;
        }
    }

    queue_destroy(q, false);
    hashmap_destroy(visited, false);
    return reachable;
}

bool graph_add_parent_child(FamilyGraph *graph, const char *parent_id, const char *child_id, 
                           char *err_msg, size_t err_len) {
    if (!graph || !parent_id || !child_id) {
        if (err_msg) snprintf(err_msg, err_len, "Invalid parameters.");
        return false;
    }

    char norm_parent[MAX_ID_LEN];
    char norm_child[MAX_ID_LEN];
    person_normalize_id(parent_id, norm_parent, sizeof(norm_parent));
    person_normalize_id(child_id, norm_child, sizeof(norm_child));
    parent_id = norm_parent;
    child_id = norm_child;

    if (strcmp(parent_id, child_id) == 0) {
        if (err_msg) snprintf(err_msg, err_len, "An individual cannot be their own parent.");
        return false;
    }

    GraphVertex *p_v = graph_get_vertex(graph, parent_id);
    if (!p_v) {
        if (err_msg) snprintf(err_msg, err_len, "Parent ID '%s' does not exist in graph.", parent_id);
        return false;
    }

    GraphVertex *c_v = graph_get_vertex(graph, child_id);
    if (!c_v) {
        if (err_msg) snprintf(err_msg, err_len, "Child ID '%s' does not exist in graph.", child_id);
        return false;
    }

    // Check if relationship already exists
    if (edge_list_contains(p_v->children, child_id)) {
        if (err_msg) snprintf(err_msg, err_len, "Relationship already exists between '%s' and '%s'.", parent_id, child_id);
        return false;
    }

    // Spouses cannot be parent and child
    if (graph_has_spouse(p_v, child_id) || graph_has_spouse(c_v, parent_id)) {
        if (err_msg) snprintf(err_msg, err_len, "Invalid relationship: '%s' and '%s' are recorded as spouses and cannot be parent and child.", parent_id, child_id);
        return false;
    }

    // Co-parents (sharing a common child) cannot be parent and child
    if (share_child(p_v, c_v)) {
        if (err_msg) snprintf(err_msg, err_len, "Invalid relationship: '%s' and '%s' share a common child (co-parents) and cannot be parent and child.", parent_id, child_id);
        return false;
    }

    // Siblings cannot be parent and child
    if (share_parent(p_v, c_v)) {
        if (err_msg) snprintf(err_msg, err_len, "Invalid relationship: '%s' and '%s' share a parent (siblings).", parent_id, child_id);
        return false;
    }

    // Marriage-before-parents loophole: existing child of p_v cannot already be spouse of child_id
    Edge *existing_c = p_v->children;
    while (existing_c) {
        if (existing_c->target && graph_has_spouse(existing_c->target, child_id)) {
            if (err_msg) snprintf(err_msg, err_len, "Invalid relationship: '%s' is already recorded as spouse of '%s' (another child of '%s'). Siblings cannot be spouses.",
                                  child_id, existing_c->target_id, parent_id);
            return false;
        }
        existing_c = existing_c->next;
    }

    // Two-parent cross-family check: candidate parent cannot be a sibling, ancestor, or descendant of the child's existing parent
    Edge *existing_p = c_v->parents;
    while (existing_p) {
        GraphVertex *ep_v = existing_p->target;
        if (ep_v && ep_v->person) {
            if (share_parent(p_v, ep_v)) {
                if (err_msg) snprintf(err_msg, err_len,
                    "Invalid relationship: '%s' and '%s' (existing parent of '%s') share a parent (siblings) and cannot be co-parents.",
                    parent_id, ep_v->person->id, child_id);
                return false;
            }
            if (is_reachable_parent_to_child(graph, parent_id, ep_v->person->id) ||
                is_reachable_parent_to_child(graph, ep_v->person->id, parent_id)) {
                if (err_msg) snprintf(err_msg, err_len,
                    "Invalid relationship: '%s' and '%s' (existing parent of '%s') are in a direct ancestor-descendant line and cannot be co-parents.",
                    parent_id, ep_v->person->id, child_id);
                return false;
            }
        }
        existing_p = existing_p->next;
    }

    // Cycle detection: Can parent_id be reached from child_id?
    // If child_id is already an ancestor of parent_id, adding parent -> child creates a cycle!
    if (is_reachable_parent_to_child(graph, child_id, parent_id)) {
        if (err_msg) snprintf(err_msg, err_len, "Cycle detected: '%s' is already a descendant of '%s'. Adding this edge would create an ancestral loop.", parent_id, child_id);
        return false;
    }

    // Chronological sanity checks
    if (p_v->person && c_v->person) {
        if (p_v->person->birth_year > 0 && c_v->person->birth_year > 0 &&
            p_v->person->birth_year >= c_v->person->birth_year) {
            if (err_msg) snprintf(err_msg, err_len, "Invalid timeline: parent '%s' (born %d) cannot be born in the same year or after child '%s' (born %d).",
                                  p_v->person->name, p_v->person->birth_year, c_v->person->name, c_v->person->birth_year);
            return false;
        }
        if (p_v->person->death_year > 0 && c_v->person->birth_year > 0 &&
            c_v->person->birth_year > p_v->person->death_year + 1) {
            if (err_msg) snprintf(err_msg, err_len, "Invalid timeline: child '%s' (born %d) cannot be born after parent '%s' died (%d).",
                                  c_v->person->name, c_v->person->birth_year, p_v->person->name, p_v->person->death_year);
            return false;
        }
    }

    // Biological check: maximum 2 parents
    if (c_v->in_degree >= 2) {
        if (err_msg) snprintf(err_msg, err_len, "Child '%s' already has 2 parents recorded.", child_id);
        return false;
    }

    // Add to parent's children list
    Edge *out_edge = edge_create(child_id, c_v);
    if (!out_edge) {
        if (err_msg) snprintf(err_msg, err_len, "Memory allocation failed for edge.");
        return false;
    }
    out_edge->next = p_v->children;
    p_v->children = out_edge;
    p_v->out_degree++;

    // Add to child's parents list
    Edge *in_edge = edge_create(parent_id, p_v);
    if (!in_edge) {
        edge_list_remove(&p_v->children, child_id);
        p_v->out_degree--;
        if (err_msg) snprintf(err_msg, err_len, "Memory allocation failed for reverse edge.");
        return false;
    }
    in_edge->next = c_v->parents;
    c_v->parents = in_edge;
    c_v->in_degree++;

    graph->edge_count_parent_child++;
    return true;
}

bool graph_remove_parent_child(FamilyGraph *graph, const char *parent_id, const char *child_id, 
                              char *err_msg, size_t err_len) {
    if (!graph || !parent_id || !child_id) {
        if (err_msg) snprintf(err_msg, err_len, "Invalid parameters.");
        return false;
    }

    char norm_parent[MAX_ID_LEN];
    char norm_child[MAX_ID_LEN];
    person_normalize_id(parent_id, norm_parent, sizeof(norm_parent));
    person_normalize_id(child_id, norm_child, sizeof(norm_child));
    parent_id = norm_parent;
    child_id = norm_child;

    GraphVertex *p_v = graph_get_vertex(graph, parent_id);
    GraphVertex *c_v = graph_get_vertex(graph, child_id);

    if (!p_v || !c_v) {
        if (err_msg) snprintf(err_msg, err_len, "Specified member not found.");
        return false;
    }

    bool removed_child = edge_list_remove(&p_v->children, child_id);
    bool removed_parent = edge_list_remove(&c_v->parents, parent_id);

    if (removed_child) p_v->out_degree--;
    if (removed_parent) c_v->in_degree--;

    if (removed_child || removed_parent) {
        if (graph->edge_count_parent_child > 0) graph->edge_count_parent_child--;
        return true;
    }

    if (err_msg) snprintf(err_msg, err_len, "No parent-child relationship between '%s' and '%s'.", parent_id, child_id);
    return false;
}

bool graph_add_spouse(FamilyGraph *graph, const char *person_a, const char *person_b, 
                     char *err_msg, size_t err_len) {
    if (!graph || !person_a || !person_b) {
        if (err_msg) snprintf(err_msg, err_len, "Invalid parameters.");
        return false;
    }

    char norm_a[MAX_ID_LEN];
    char norm_b[MAX_ID_LEN];
    person_normalize_id(person_a, norm_a, sizeof(norm_a));
    person_normalize_id(person_b, norm_b, sizeof(norm_b));
    person_a = norm_a;
    person_b = norm_b;

    if (strcmp(person_a, person_b) == 0) {
        if (err_msg) snprintf(err_msg, err_len, "An individual cannot be their own spouse.");
        return false;
    }

    GraphVertex *va = graph_get_vertex(graph, person_a);
    GraphVertex *vb = graph_get_vertex(graph, person_b);

    if (!va || !vb) {
        if (err_msg) snprintf(err_msg, err_len, "One or both individuals not found.");
        return false;
    }

    if (edge_list_contains(va->spouses, person_b)) {
        if (err_msg) snprintf(err_msg, err_len, "Spouse relationship already exists.");
        return false;
    }

    // Parents/ancestors/descendants cannot be spouses
    if (is_reachable_parent_to_child(graph, person_a, person_b)) {
        if (err_msg) snprintf(err_msg, err_len, "Invalid relationship: '%s' is an ancestor of '%s'. A parent or ancestor cannot be a spouse.", person_a, person_b);
        return false;
    }
    if (is_reachable_parent_to_child(graph, person_b, person_a)) {
        if (err_msg) snprintf(err_msg, err_len, "Invalid relationship: '%s' is an ancestor of '%s'. A parent or ancestor cannot be a spouse.", person_b, person_a);
        return false;
    }

    // Siblings cannot be spouses
    if (share_parent(va, vb)) {
        if (err_msg) snprintf(err_msg, err_len, "Invalid relationship: '%s' and '%s' share a parent (siblings) and cannot be spouses.", person_a, person_b);
        return false;
    }

    // Lifespan overlap check
    if (va->person && vb->person) {
        if (va->person->birth_year > 0 && vb->person->death_year > 0 &&
            va->person->birth_year > vb->person->death_year) {
            if (err_msg) snprintf(err_msg, err_len, "Invalid timeline: '%s' (born %d) could not be a spouse of '%s' (died %d).",
                                  va->person->name, va->person->birth_year, vb->person->name, vb->person->death_year);
            return false;
        }
        if (vb->person->birth_year > 0 && va->person->death_year > 0 &&
            vb->person->birth_year > va->person->death_year) {
            if (err_msg) snprintf(err_msg, err_len, "Invalid timeline: '%s' (born %d) could not be a spouse of '%s' (died %d).",
                                  vb->person->name, vb->person->birth_year, va->person->name, va->person->death_year);
            return false;
        }
    }

    Edge *ea = edge_create(person_b, vb);
    Edge *eb = edge_create(person_a, va);
    if (!ea || !eb) {
        if (ea) free(ea);
        if (eb) free(eb);
        if (err_msg) snprintf(err_msg, err_len, "Memory allocation failed for spouse edge.");
        return false;
    }

    ea->next = va->spouses;
    va->spouses = ea;

    eb->next = vb->spouses;
    vb->spouses = eb;

    graph->edge_count_spouse++;
    return true;
}

bool graph_remove_spouse(FamilyGraph *graph, const char *person_a, const char *person_b, 
                        char *err_msg, size_t err_len) {
    if (!graph || !person_a || !person_b) {
        if (err_msg) snprintf(err_msg, err_len, "Invalid parameters.");
        return false;
    }

    char norm_a[MAX_ID_LEN];
    char norm_b[MAX_ID_LEN];
    person_normalize_id(person_a, norm_a, sizeof(norm_a));
    person_normalize_id(person_b, norm_b, sizeof(norm_b));
    person_a = norm_a;
    person_b = norm_b;

    GraphVertex *va = graph_get_vertex(graph, person_a);
    GraphVertex *vb = graph_get_vertex(graph, person_b);

    if (!va || !vb) {
        if (err_msg) snprintf(err_msg, err_len, "Individuals not found.");
        return false;
    }

    bool r1 = edge_list_remove(&va->spouses, person_b);
    bool r2 = edge_list_remove(&vb->spouses, person_a);

    if (r1 || r2) {
        if (graph->edge_count_spouse > 0) graph->edge_count_spouse--;
        return true;
    }

    if (err_msg) snprintf(err_msg, err_len, "No spouse relationship found between '%s' and '%s'.", person_a, person_b);
    return false;
}

bool graph_has_child(const GraphVertex *parent_v, const char *child_id) {
    if (!parent_v || !child_id) return false;
    char norm_id[MAX_ID_LEN];
    person_normalize_id(child_id, norm_id, sizeof(norm_id));
    return edge_list_contains(parent_v->children, norm_id);
}

bool graph_has_parent(const GraphVertex *child_v, const char *parent_id) {
    if (!child_v || !parent_id) return false;
    char norm_id[MAX_ID_LEN];
    person_normalize_id(parent_id, norm_id, sizeof(norm_id));
    return edge_list_contains(child_v->parents, norm_id);
}

bool graph_has_spouse(const GraphVertex *v, const char *spouse_id) {
    if (!v || !spouse_id) return false;
    char norm_id[MAX_ID_LEN];
    person_normalize_id(spouse_id, norm_id, sizeof(norm_id));
    return edge_list_contains(v->spouses, norm_id);
}

cJSON* graph_to_json(const FamilyGraph *graph) {
    if (!graph) return NULL;

    cJSON *root = cJSON_CreateObject();
    cJSON *people_arr = cJSON_CreateArray();
    cJSON *pc_edges_arr = cJSON_CreateArray();
    cJSON *sp_edges_arr = cJSON_CreateArray();

    // Iterate through all vertices
    GraphVertex *v = graph->vertices_head;
    while (v) {
        cJSON_AddItemToArray(people_arr, person_to_json(v->person));

        // Parent -> Child edges
        Edge *c = v->children;
        while (c) {
            cJSON *edge_obj = cJSON_CreateObject();
            cJSON_AddStringToObject(edge_obj, "parent_id", v->person->id);
            cJSON_AddStringToObject(edge_obj, "child_id", c->target_id);
            cJSON_AddItemToArray(pc_edges_arr, edge_obj);
            c = c->next;
        }

        // Spouse edges (only add once per pair: id1 < id2 to avoid duplicates)
        Edge *s = v->spouses;
        while (s) {
            if (strcmp(v->person->id, s->target_id) < 0) {
                cJSON *sp_obj = cJSON_CreateObject();
                cJSON_AddStringToObject(sp_obj, "person_a", v->person->id);
                cJSON_AddStringToObject(sp_obj, "person_b", s->target_id);
                cJSON_AddItemToArray(sp_edges_arr, sp_obj);
            }
            s = s->next;
        }

        v = v->next;
    }

    cJSON_AddItemToObject(root, "people", people_arr);
    cJSON_AddItemToObject(root, "parent_child_edges", pc_edges_arr);
    cJSON_AddItemToObject(root, "spouse_edges", sp_edges_arr);
    cJSON_AddNumberToObject(root, "total_people", graph->vertex_count);
    cJSON_AddNumberToObject(root, "total_parent_child", graph->edge_count_parent_child);
    cJSON_AddNumberToObject(root, "total_spouses", graph->edge_count_spouse);

    return root;
}

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <assert.h>

#include "person.h"
#include "hashmap.h"
#include "queue.h"
#include "stack.h"
#include "graph.h"
#include "algorithms.h"
#include "storage.h"

static int g_tests_passed = 0;
static int g_tests_failed = 0;

#define TEST_ASSERT(cond, msg) do { \
    if (cond) { \
        printf("  [PASS] %s\n", msg); \
        g_tests_passed++; \
    } else { \
        printf("  [FAIL] %s (Line %d)\n", msg, __LINE__); \
        g_tests_failed++; \
    } \
} while(0)

void test_person(void) {
    printf("\n--- Test Suite 1: Person Management ---\n");
    Person *p = person_create("T01", "Alan Turing", "Male", 1912, 1954, 0, "Mathematician");
    TEST_ASSERT(p != NULL, "Person creation succeeds");
    TEST_ASSERT(strcmp(p->id, "T01") == 0, "Person ID matches");
    TEST_ASSERT(strcmp(p->name, "Alan Turing") == 0, "Person Name matches");

    char err[128];
    TEST_ASSERT(person_validate(p, err, sizeof(err)), "Person validation passes for valid person");

    // Invalid person: death year before birth year
    Person *invalid = person_create("T02", "Time Traveler", "Other", 2000, 1990, 0, "");
    TEST_ASSERT(!person_validate(invalid, err, sizeof(err)), "Person validation fails when death_year < birth_year");
    person_free(invalid);

    // Deep copy
    Person *clone = person_clone(p);
    TEST_ASSERT(clone != NULL && strcmp(clone->name, p->name) == 0, "Person cloning creates identical copy");
    person_free(clone);
    person_free(p);
}

void test_hashmap(void) {
    printf("\n--- Test Suite 2: Hash Table with Chaining ---\n");
    HashMap *map = hashmap_create(7); // Small capacity to force collisions
    TEST_ASSERT(map != NULL, "HashMap creation succeeds");

    int v1 = 100, v2 = 200, v3 = 300, v4 = 400;
    hashmap_put(map, "id_alpha", &v1);
    hashmap_put(map, "id_beta", &v2);
    hashmap_put(map, "id_gamma", &v3);
    hashmap_put(map, "id_delta", &v4);

    TEST_ASSERT(hashmap_size(map) == 4, "HashMap size is 4");
    TEST_ASSERT(*(int*)hashmap_get(map, "id_alpha") == 100, "Retrieve 'id_alpha'");
    TEST_ASSERT(*(int*)hashmap_get(map, "id_gamma") == 300, "Retrieve 'id_gamma'");
    TEST_ASSERT(hashmap_get(map, "id_nonexistent") == NULL, "Nonexistent key returns NULL");

    // Update existing key
    int v1_new = 999;
    hashmap_put(map, "id_alpha", &v1_new);
    TEST_ASSERT(*(int*)hashmap_get(map, "id_alpha") == 999, "Update existing key");
    TEST_ASSERT(hashmap_size(map) == 4, "Size unchanged after update");

    // Check collision metrics
    size_t total = 0, collisions = 0, max_chain = 0;
    double load_factor = 0.0;
    hashmap_get_stats(map, &total, &collisions, &max_chain, &load_factor);
    TEST_ASSERT(max_chain >= 1, "Collision chaining tracks chain lengths");
    printf("    -> Stats: Keys=%zu, Collisions=%zu, MaxChain=%zu, LoadFactor=%.2f\n", 
           total, collisions, max_chain, load_factor);

    // Remove key
    void *rem = hashmap_remove(map, "id_beta");
    TEST_ASSERT(rem == &v2, "Removed key returns expected pointer");
    TEST_ASSERT(!hashmap_contains(map, "id_beta"), "Key no longer exists after remove");
    TEST_ASSERT(hashmap_size(map) == 3, "Size decremented to 3");

    hashmap_destroy(map, false);
}

void test_queue(void) {
    printf("\n--- Test Suite 3: Dynamic FIFO Queue ---\n");
    Queue *q = queue_create();
    TEST_ASSERT(q != NULL, "Queue created");
    TEST_ASSERT(queue_is_empty(q), "New queue is empty");

    int a = 1, b = 2, c = 3;
    queue_enqueue(q, &a);
    queue_enqueue(q, &b);
    queue_enqueue(q, &c);

    TEST_ASSERT(queue_size(q) == 3, "Queue size is 3");
    TEST_ASSERT(*(int*)queue_peek(q) == 1, "Queue peek returns first enqueued element");
    TEST_ASSERT(*(int*)queue_dequeue(q) == 1, "First dequeue is 1 (FIFO)");
    TEST_ASSERT(*(int*)queue_dequeue(q) == 2, "Second dequeue is 2 (FIFO)");
    TEST_ASSERT(*(int*)queue_dequeue(q) == 3, "Third dequeue is 3 (FIFO)");
    TEST_ASSERT(queue_is_empty(q), "Queue is empty after 3 dequeues");

    queue_destroy(q, false);
}

void test_stack(void) {
    printf("\n--- Test Suite 4: Dynamic LIFO Stack ---\n");
    Stack *s = stack_create();
    TEST_ASSERT(s != NULL, "Stack created");
    TEST_ASSERT(stack_is_empty(s), "New stack is empty");

    int a = 10, b = 20, c = 30;
    stack_push(s, &a);
    stack_push(s, &b);
    stack_push(s, &c);

    TEST_ASSERT(stack_size(s) == 3, "Stack size is 3");
    TEST_ASSERT(*(int*)stack_peek(s) == 30, "Stack peek returns top element (30)");
    TEST_ASSERT(*(int*)stack_pop(s) == 30, "First pop is 30 (LIFO)");
    TEST_ASSERT(*(int*)stack_pop(s) == 20, "Second pop is 20 (LIFO)");
    TEST_ASSERT(*(int*)stack_pop(s) == 10, "Third pop is 10 (LIFO)");
    TEST_ASSERT(stack_is_empty(s), "Stack is empty after 3 pops");

    stack_destroy(s, false);
}

void test_graph_and_cycle_detection(void) {
    printf("\n--- Test Suite 5: Graph Adjacency List & Cycle Detection ---\n");
    FamilyGraph *g = graph_create();
    TEST_ASSERT(g != NULL, "Graph created");

    char err[256];
    graph_add_person(g, person_create("G1", "Grandparent", "Female", 1930, 0, 1, ""), err, sizeof(err));
    graph_add_person(g, person_create("P1", "Parent", "Male", 1960, 0, 1, ""), err, sizeof(err));
    graph_add_person(g, person_create("C1", "Child", "Female", 1990, 0, 1, ""), err, sizeof(err));

    TEST_ASSERT(g->vertex_count == 3, "Added 3 people to graph");

    // Connect G1 -> P1, P1 -> C1
    TEST_ASSERT(graph_add_parent_child(g, "G1", "P1", err, sizeof(err)), "Add Parent-Child G1 -> P1");
    TEST_ASSERT(graph_add_parent_child(g, "P1", "C1", err, sizeof(err)), "Add Parent-Child P1 -> C1");

    // Attempt to add C1 -> G1 (should FAIL due to Cycle Detection!)
    bool cycle_result = graph_add_parent_child(g, "C1", "G1", err, sizeof(err));
    TEST_ASSERT(!cycle_result, "Cycle detection prevents descendant C1 from becoming parent of ancestor G1");
    printf("    -> Rejected Cycle Message: \"%s\"\n", err);

    // Attempt self-parent (C1 -> C1)
    bool self_cycle = graph_add_parent_child(g, "C1", "C1", err, sizeof(err));
    TEST_ASSERT(!self_cycle, "Self-parenting rejected");

    // Add spouse
    graph_add_person(g, person_create("P2", "Parent Spouse", "Female", 1962, 0, 1, ""), err, sizeof(err));
    TEST_ASSERT(graph_add_spouse(g, "P1", "P2", err, sizeof(err)), "Add mutual spouse P1 <-> P2");
    TEST_ASSERT(graph_has_spouse(graph_get_vertex(g, "P1"), "P2"), "P1 has spouse P2");
    TEST_ASSERT(graph_has_spouse(graph_get_vertex(g, "P2"), "P1"), "P2 has spouse P1");

    // Both parents connected to one child, 3rd parent rejected
    TEST_ASSERT(graph_add_parent_child(g, "P2", "C1", err, sizeof(err)), "Add second parent P2 -> C1");
    TEST_ASSERT(graph_get_vertex(g, "C1")->in_degree == 2, "Child C1 has 2 parents");
    graph_add_person(g, person_create("P3", "Extra Parent", "Male", 1961, 0, 1, ""), err, sizeof(err));
    TEST_ASSERT(!graph_add_parent_child(g, "P3", "C1", err, sizeof(err)), "Reject 3rd parent for C1");

    // Parent/ancestor cannot be spouse & spouse cannot be parent
    TEST_ASSERT(!graph_add_spouse(g, "P1", "C1", err, sizeof(err)), "Reject parent P1 as spouse of child C1");
    TEST_ASSERT(!graph_add_spouse(g, "G1", "C1", err, sizeof(err)), "Reject grandparent G1 as spouse of grandchild C1");
    TEST_ASSERT(!graph_add_parent_child(g, "P1", "P2", err, sizeof(err)), "Reject spouse P1 as parent of spouse P2");

    // Siblings cannot be spouses or parent-child
    graph_add_person(g, person_create("C2", "Sibling Child", "Male", 1992, 0, 1, ""), err, sizeof(err));
    TEST_ASSERT(graph_add_parent_child(g, "P1", "C2", err, sizeof(err)), "Add sibling C2 under P1");
    TEST_ASSERT(!graph_add_spouse(g, "C1", "C2", err, sizeof(err)), "Reject siblings C1 and C2 as spouses");
    TEST_ASSERT(!graph_add_parent_child(g, "C1", "C2", err, sizeof(err)), "Reject sibling C1 as parent of sibling C2");

    // Timeline paradoxes rejected
    graph_add_person(g, person_create("Y1", "Young Person", "Female", 2005, 0, 1, ""), err, sizeof(err));
    TEST_ASSERT(!graph_add_parent_child(g, "Y1", "C1", err, sizeof(err)), "Reject parent born after child");
    graph_add_person(g, person_create("D1", "Deceased Early", "Male", 1900, 1950, 0, ""), err, sizeof(err));
    TEST_ASSERT(!graph_add_parent_child(g, "D1", "C1", err, sizeof(err)), "Reject child born decades after parent died");
    TEST_ASSERT(!graph_add_spouse(g, "D1", "Y1", err, sizeof(err)), "Reject spouse born after partner died");

    graph_destroy(g);
}

void test_deletion_cascade(void) {
    printf("\n--- Test Suite 6: Member Deletion & Consistency Maintenance ---\n");
    FamilyGraph *g = graph_create();
    char err[256];

    graph_add_person(g, person_create("A", "Person A", "Male", 1950, 0, 1, ""), err, sizeof(err));
    graph_add_person(g, person_create("B", "Person B", "Female", 1952, 0, 1, ""), err, sizeof(err));
    graph_add_person(g, person_create("C", "Person C", "Male", 1980, 0, 1, ""), err, sizeof(err));

    graph_add_spouse(g, "A", "B", err, sizeof(err));
    graph_add_parent_child(g, "A", "C", err, sizeof(err));
    graph_add_parent_child(g, "B", "C", err, sizeof(err));

    TEST_ASSERT(g->vertex_count == 3, "Initial 3 members");
    TEST_ASSERT(g->edge_count_parent_child == 2, "2 parent-child edges");
    TEST_ASSERT(g->edge_count_spouse == 1, "1 spouse edge pair");

    // Delete Person A
    bool del_ok = graph_remove_person(g, "A", err, sizeof(err));
    TEST_ASSERT(del_ok, "Deleted Person A");
    TEST_ASSERT(g->vertex_count == 2, "Vertex count decremented to 2");
    TEST_ASSERT(graph_get_person(g, "A") == NULL, "Person A no longer found in Hash Table");

    // Verify Person B no longer lists A as spouse
    GraphVertex *vb = graph_get_vertex(g, "B");
    TEST_ASSERT(!graph_has_spouse(vb, "A"), "Person B spouse reference to A cleanly removed");

    // Verify Person C no longer lists A as parent
    GraphVertex *vc = graph_get_vertex(g, "C");
    TEST_ASSERT(!graph_has_parent(vc, "A"), "Person C parent reference to A cleanly removed");
    TEST_ASSERT(graph_has_parent(vc, "B"), "Person C still correctly retains parent B");

    graph_destroy(g);
}

void test_algorithms_and_pathfinding(void) {
    printf("\n--- Test Suite 7: BFS Generations, Descendants, DFS Ancestors & Relationship Paths ---\n");
    FamilyGraph *g = graph_create();
    storage_load_sample_dataset(g);

    // 1. Generations computation
    algo_compute_generations(g);
    Person *p_arthur = graph_get_person(g, "P01");
    Person *p_julian = graph_get_person(g, "P03");
    Person *p_clara = graph_get_person(g, "P04");
    Person *p_lucas = graph_get_person(g, "P08");
    Person *p_zoe = graph_get_person(g, "P15");
    Person *p_leo = graph_get_person(g, "P14");

    TEST_ASSERT(p_arthur && p_arthur->generation == 1, "Arthur Sterling is Generation 1 (Founder)");
    TEST_ASSERT(p_julian && p_julian->generation == 2, "Julian Sterling is Generation 2 (Son)");
    TEST_ASSERT(p_clara && p_clara->generation == 2, "Clara Bennett (spouse) aligns to Generation 2");
    TEST_ASSERT(p_lucas && p_lucas->generation == 3, "Lucas Sterling is Generation 3 (Grandson)");
    TEST_ASSERT(p_zoe && p_zoe->generation == 3, "Zoe Martinez (spouse) aligns to Generation 3");
    TEST_ASSERT(p_leo && p_leo->generation == 4, "Leo Sterling is Generation 4 (Great-grandson)");

    // 2. DFS Ancestors of Lucas (P08)
    cJSON *anc_res = algo_get_ancestors(g, "P08");
    cJSON *anc_arr = cJSON_GetObjectItem(anc_res, "ancestors");
    int anc_count = cJSON_GetArraySize(anc_arr);
    TEST_ASSERT(anc_count >= 4, "Lucas has at least 4 recorded ancestors (Julian, Clara, Arthur, Eleanor)");
    cJSON_Delete(anc_res);

    // 3. BFS Descendants of Arthur (P01)
    cJSON *desc_res = algo_get_descendants(g, "P01");
    cJSON *desc_arr = cJSON_GetObjectItem(desc_res, "descendants");
    int desc_count = cJSON_GetArraySize(desc_arr);
    TEST_ASSERT(desc_count >= 8, "Arthur has multiple descendants across generations");
    cJSON_Delete(desc_res);

    // 4. Relationship Classification
    // Arthur (P01) to Lucas (P08) -> Grandson
    cJSON *rel_ag = algo_classify_relationship(g, "P01", "P08");
    const char *rel_name1 = cJSON_GetObjectItem(rel_ag, "relationship")->valuestring;
    TEST_ASSERT(strcmp(rel_name1, "Grandson") == 0, "Arthur -> Lucas classified as 'Grandson'");
    cJSON_Delete(rel_ag);

    // Julian (P03) and Beatrice (P05) -> Siblings
    cJSON *rel_jb = algo_classify_relationship(g, "P03", "P05");
    const char *rel_name2 = cJSON_GetObjectItem(rel_jb, "relationship")->valuestring;
    TEST_ASSERT(strcmp(rel_name2, "Sister") == 0, "Julian -> Beatrice classified as 'Sister'");
    cJSON_Delete(rel_jb);

    // Lucas (P08) and Sophia (P10) -> First Cousins
    cJSON *rel_ls = algo_classify_relationship(g, "P08", "P10");
    const char *rel_name3 = cJSON_GetObjectItem(rel_ls, "relationship")->valuestring;
    TEST_ASSERT(strcmp(rel_name3, "First Cousin") == 0, "Lucas and Sophia classified as 'First Cousin'");
    cJSON_Delete(rel_ls);

    // 5. Shortest path finding
    cJSON *path_obj = algo_find_relationship_path(g, "P08", "P10");
    int path_dist = cJSON_GetObjectItem(path_obj, "distance")->valueint;
    TEST_ASSERT(path_dist > 0, "Found connecting path between first cousins Lucas & Sophia");
    cJSON_Delete(path_obj);

    graph_destroy(g);
}

void test_persistence(void) {
    printf("\n--- Test Suite 8: File Persistence (C File Handling) ---\n");
#ifdef _WIN32
    char test_p_file[512];
    char test_r_file[512];
    const char *tmp_dir = getenv("TEMP");
    if (!tmp_dir || !tmp_dir[0]) tmp_dir = getenv("TMP");
    if (!tmp_dir || !tmp_dir[0]) tmp_dir = ".";
    snprintf(test_p_file, sizeof(test_p_file), "%s\\test_kingraph_people.dat", tmp_dir);
    snprintf(test_r_file, sizeof(test_r_file), "%s\\test_kingraph_rel.dat", tmp_dir);
#else
    const char *test_p_file = "/tmp/test_kingraph_people.dat";
    const char *test_r_file = "/tmp/test_kingraph_rel.dat";
#endif

    FamilyGraph *g1 = graph_create();
    storage_load_sample_dataset(g1);
    size_t orig_people = g1->vertex_count;
    size_t orig_edges = g1->edge_count_parent_child;

    bool saved = storage_save(g1, test_p_file, test_r_file);
    TEST_ASSERT(saved, "Successfully saved family graph to C files");
    graph_destroy(g1);

    // Reload into a fresh graph
    FamilyGraph *g2 = graph_create();
    char err[256];
    bool loaded = storage_load(g2, test_p_file, test_r_file, err, sizeof(err));
    TEST_ASSERT(loaded, "Successfully loaded family graph from C files");
    TEST_ASSERT(g2->vertex_count == orig_people, "Loaded person count matches saved count");
    TEST_ASSERT(g2->edge_count_parent_child == orig_edges, "Loaded parent-child count matches saved count");

    graph_destroy(g2);
    remove(test_p_file);
    remove(test_r_file);
}

void test_phase1_and_phase2_fixes(void) {
    printf("\n--- Test Suite 9: Phase 1 Bug Fixes & Phase 2 Family Clusters ---\n");
    char err[256] = {0};

    // 1. HashMap update does NOT inflate collision count
    HashMap *hm = hashmap_create(127);
    int val1 = 10, val2 = 20;
    hashmap_put(hm, "K01", &val1);
    hashmap_put(hm, "K01", &val2);
    size_t t_keys = 0, t_col = 0, t_max = 0;
    double t_lf = 0.0;
    hashmap_get_stats(hm, &t_keys, &t_col, &t_max, &t_lf);
    TEST_ASSERT(t_keys == 1 && t_col == 0, "HashMap update on lone bucket does not count as collision");
    hashmap_destroy(hm, false);

    // 2. Person validation: whitespace name, delimiter chars, year bounds, death_year forces is_living=0
    Person *ws_p = person_create("V01", "   \t  ", "Unknown", 1990, 0, 1, "");
    TEST_ASSERT(ws_p != NULL && !person_validate(ws_p, err, sizeof(err)), "Reject whitespace-only name");
    person_free(ws_p);

    Person *pipe_p = person_create("V02", "Bad|Name", "Male", 1990, 0, 1, "");
    TEST_ASSERT(pipe_p != NULL && !person_validate(pipe_p, err, sizeof(err)), "Reject '|' delimiter in name");
    person_free(pipe_p);

    Person *bio_nl = person_create("V03", "Valid Name", "Male", 1990, 0, 1, "Line1\nLine2");
    TEST_ASSERT(bio_nl != NULL && !person_validate(bio_nl, err, sizeof(err)), "Reject newline in bio");
    person_free(bio_nl);

    Person *bad_yr = person_create("V04", "Ancient Person", "Male", 500, 0, 1, "");
    TEST_ASSERT(bad_yr != NULL && !person_validate(bad_yr, err, sizeof(err)), "Reject birth_year outside 1000..2030");
    person_free(bad_yr);

    Person *dead_flag = person_create("v05", "Deceased Person", "Female", 1950, 2020, 1, "");
    TEST_ASSERT(dead_flag != NULL && dead_flag->is_living == 0, "death_year > 0 forces is_living = 0");
    TEST_ASSERT(strcmp(dead_flag->id, "V05") == 0, "ID auto-normalized to uppercase (v05 -> V05)");
    person_free(dead_flag);

    // 3. Uppercase lookup & duplicate protection, marriage-before-parents loophole, co-parent block
    FamilyGraph *g = graph_create();
    graph_add_person(g, person_create("p01", "Parent One", "Male", 1960, 0, 1, ""), err, sizeof(err));
    TEST_ASSERT(graph_get_person(g, "p01") != NULL && graph_get_person(g, "P01") != NULL, "Case-insensitive ID lookup matches uppercase key");
    TEST_ASSERT(!graph_add_person(g, person_create("P01", "Dup", "Male", 1965, 0, 1, ""), err, sizeof(err)), "Duplicate ID rejected regardless of case");

    // Marriage-before-parents sibling loophole
    graph_add_person(g, person_create("S1", "Sibling One", "Male", 1990, 0, 1, ""), err, sizeof(err));
    graph_add_person(g, person_create("S2", "Sibling Two", "Female", 1992, 0, 1, ""), err, sizeof(err));
    TEST_ASSERT(graph_add_spouse(g, "s1", "s2", err, sizeof(err)), "Unlinked S1 and S2 marry first");
    TEST_ASSERT(graph_add_parent_child(g, "p01", "s1", err, sizeof(err)), "Link P01 -> S1");
    TEST_ASSERT(!graph_add_parent_child(g, "P01", "S2", err, sizeof(err)), "Block P01 -> S2 (marriage-before-parents sibling loophole)");

    // Co-parents cannot become parent and child
    graph_add_person(g, person_create("CP1", "CoParent One", "Male", 1970, 0, 1, ""), err, sizeof(err));
    graph_add_person(g, person_create("CP2", "CoParent Two", "Female", 1972, 0, 1, ""), err, sizeof(err));
    graph_add_person(g, person_create("CH1", "Shared Child", "Male", 2000, 0, 1, ""), err, sizeof(err));
    TEST_ASSERT(graph_add_parent_child(g, "CP1", "CH1", err, sizeof(err)), "Link CP1 -> CH1");
    TEST_ASSERT(graph_add_parent_child(g, "CP2", "CH1", err, sizeof(err)), "Link CP2 -> CH1");
    TEST_ASSERT(!graph_add_parent_child(g, "CP1", "CP2", err, sizeof(err)), "Block co-parent CP1 from becoming parent of CP2");

    // Two-parent cross-family check: sibling or ancestor of existing parent cannot be 2nd parent
    graph_add_person(g, person_create("GP0", "Elder Parent", "Male", 1945, 0, 1, ""), err, sizeof(err));
    graph_add_person(g, person_create("SIB1", "First Sibling", "Male", 1975, 0, 1, ""), err, sizeof(err));
    graph_add_person(g, person_create("SIB2", "Second Sibling", "Female", 1977, 0, 1, ""), err, sizeof(err));
    graph_add_person(g, person_create("KID1", "Nephew Kid", "Male", 2005, 0, 1, ""), err, sizeof(err));
    graph_add_parent_child(g, "GP0", "SIB1", err, sizeof(err));
    graph_add_parent_child(g, "GP0", "SIB2", err, sizeof(err));
    TEST_ASSERT(graph_add_parent_child(g, "SIB1", "KID1", err, sizeof(err)), "Link SIB1 -> KID1");
    TEST_ASSERT(!graph_add_parent_child(g, "SIB2", "KID1", err, sizeof(err)), "Block sibling SIB2 from becoming 2nd parent of SIB1's child");
    TEST_ASSERT(!graph_add_parent_child(g, "GP0", "KID1", err, sizeof(err)), "Block ancestor GP0 from becoming 2nd parent of SIB1's child");

    // Trailing whitespace in surname should still extract clean cluster label
    FamilyGraph *tg = graph_create();
    graph_add_person(tg, person_create("TW1", "Harry Potter   ", "Male", 1980, 0, 1, ""), err, sizeof(err));
    cJSON *tcomps = algo_get_components_json(tg);
    const char *tlabel = cJSON_GetObjectItem(cJSON_GetArrayItem(cJSON_GetObjectItem(tcomps, "clusters"), 0), "label")->valuestring;
    TEST_ASSERT(strcmp(tlabel, "Potter") == 0, "derive_component_label trims trailing spaces ('Harry Potter   ' -> 'Potter')");
    cJSON_Delete(tcomps);
    graph_destroy(tg);

    // 4. Single-known-parent sibling vs confirmed half-sibling
    graph_add_person(g, person_create("UNK1", "Unknown Parent", "Unknown", 0, 0, 0, ""), err, sizeof(err));
    graph_add_person(g, person_create("B1", "Brother One", "Male", 1995, 0, 1, ""), err, sizeof(err));
    graph_add_person(g, person_create("B2", "Sister Two", "Female", 1997, 0, 1, ""), err, sizeof(err));
    graph_add_parent_child(g, "UNK1", "B1", err, sizeof(err));
    graph_add_parent_child(g, "UNK1", "B2", err, sizeof(err));
    cJSON *rel_sib = algo_classify_relationship(g, "B1", "B2");
    TEST_ASSERT(strcmp(cJSON_GetObjectItem(rel_sib, "relationship")->valuestring, "Sister") == 0,
                "1-known-parent siblings (both in_degree==1) labeled 'Sister', not 'Half-Sister'");
    cJSON_Delete(rel_sib);

    graph_add_person(g, person_create("MOM2", "Second Mother", "Female", 1971, 0, 1, ""), err, sizeof(err));
    graph_add_parent_child(g, "MOM2", "B2", err, sizeof(err));
    cJSON *rel_half = algo_classify_relationship(g, "B1", "B2");
    TEST_ASSERT(strcmp(cJSON_GetObjectItem(rel_half, "relationship")->valuestring, "Half-Sister") == 0,
                "Confirmed different 2nd parent (in_degree==2) labeled 'Half-Sister'");
    cJSON_Delete(rel_half);

    // 5. Disconnected family clusters (Phase 2)
    cJSON *comps_before = algo_get_components_json(g);
    int count_before = cJSON_GetObjectItem(comps_before, "cluster_count")->valueint;
    TEST_ASSERT(count_before >= 3, "Undirected BFS detects multiple parallel disconnected family clusters");
    cJSON_Delete(comps_before);

    // Connect two clusters via spouse and confirm cluster_count decreases by 1
    TEST_ASSERT(graph_add_spouse(g, "CH1", "B1", err, sizeof(err)), "Connect CH1 and B1 across clusters");
    cJSON *comps_after = algo_get_components_json(g);
    int count_after = cJSON_GetObjectItem(comps_after, "cluster_count")->valueint;
    TEST_ASSERT(count_after == count_before - 1, "Linking across clusters merges them (cluster_count decrements by 1)");
    cJSON_Delete(comps_after);

    graph_destroy(g);

    // 6. Sample dataset: Great-Grandson, First Cousin Once Removed, self edge_type, sorted LCA
    FamilyGraph *sg = graph_create();
    storage_load_sample_dataset(sg);

    cJSON *rel_gg = algo_classify_relationship(sg, "P01", "P14");
    TEST_ASSERT(strcmp(cJSON_GetObjectItem(rel_gg, "relationship")->valuestring, "Great-Grandson") == 0,
                "Arthur (P01) -> Leo (P14) classified as 'Great-Grandson'");
    cJSON_Delete(rel_gg);

    cJSON *rel_ggf = algo_classify_relationship(sg, "P14", "P01");
    TEST_ASSERT(strcmp(cJSON_GetObjectItem(rel_ggf, "relationship")->valuestring, "Great-Grandfather") == 0,
                "Leo (P14) -> Arthur (P01) classified as 'Great-Grandfather'");
    cJSON_Delete(rel_ggf);

    // Sophia (P10) and Leo (P14): shared grandparents/great-grandparents Arthur/Eleanor at distances (2, 3)
    cJSON *rel_1c1r = algo_classify_relationship(sg, "P10", "P14");
    TEST_ASSERT(strcmp(cJSON_GetObjectItem(rel_1c1r, "relationship")->valuestring, "First Cousin Once Removed") == 0,
                "Sophia (P10) -> Leo (P14) classified as 'First Cousin Once Removed'");
    cJSON_Delete(rel_1c1r);

    // Verify common ancestors are sorted ascending by total_distance
    cJSON *ca_sorted = algo_find_common_ancestors(sg, "P08", "P09");
    bool is_sorted = true;
    int prev_d = -1;
    for (int i = 0; i < cJSON_GetArraySize(ca_sorted); i++) {
        int td = cJSON_GetObjectItem(cJSON_GetArrayItem(ca_sorted, i), "total_distance")->valueint;
        if (td < prev_d) is_sorted = false;
        prev_d = td;
    }
    TEST_ASSERT(is_sorted && cJSON_GetArraySize(ca_sorted) >= 2 && prev_d >= 2,
                "Common ancestors sorted ascending by total_distance (closest LCA first)");
    TEST_ASSERT(cJSON_GetObjectItem(cJSON_GetArrayItem(ca_sorted, 0), "total_distance")->valueint == 2,
                "Lucas & Maya closest LCA is at total_distance 2 (parents, not grandparents)");
    cJSON_Delete(ca_sorted);

    // Self-query path uses edge_type: "self"
    cJSON *self_path = algo_find_relationship_path(sg, "p08", "P08");
    cJSON *self_steps = cJSON_GetObjectItem(self_path, "path");
    cJSON *step0 = cJSON_GetArrayItem(self_steps, 0);
    cJSON *edge_type = cJSON_GetObjectItem(step0, "edge_type");
    TEST_ASSERT(edge_type && strcmp(edge_type->valuestring, "self") == 0,
                "Self-query path emits edge_type = 'self' (case-insensitive IDs)");
    cJSON_Delete(self_path);

    // Single-pass relationship endpoint helper includes path array
    cJSON *full_rel = algo_classify_relationship_with_path(sg, "P08", "P10", true);
    TEST_ASSERT(cJSON_GetObjectItem(full_rel, "path") != NULL,
                "algo_classify_relationship_with_path attaches BFS path array");
    cJSON_Delete(full_rel);

    // Symmetric in-law check: Sibling's Spouse & Spouse's Sibling
    // Julian (P03) -> David (P06) [sister's husband] AND David (P06) -> Julian (P03) [wife's brother]
    cJSON *inlaw_1 = algo_classify_relationship(sg, "P03", "P06");
    TEST_ASSERT(strcmp(cJSON_GetObjectItem(inlaw_1, "relationship")->valuestring, "Brother-in-law") == 0,
                "Julian (P03) -> David (P06) classified as 'Brother-in-law' (sibling's spouse)");
    cJSON_Delete(inlaw_1);

    cJSON *inlaw_2 = algo_classify_relationship(sg, "P06", "P03");
    TEST_ASSERT(strcmp(cJSON_GetObjectItem(inlaw_2, "relationship")->valuestring, "Brother-in-law") == 0,
                "David (P06) -> Julian (P03) classified as 'Brother-in-law' (spouse's sibling)");
    cJSON_Delete(inlaw_2);

    graph_destroy(sg);

    // 7. Storage load preserves empty fields (||) and skips invalid records safely
#ifdef _WIN32
    char bad_p_file[512], bad_r_file[512];
    const char *tmp_dir = getenv("TEMP");
    if (!tmp_dir || !tmp_dir[0]) tmp_dir = getenv("TMP");
    if (!tmp_dir || !tmp_dir[0]) tmp_dir = ".";
    snprintf(bad_p_file, sizeof(bad_p_file), "%s\\test_kg_empty_fields_p.dat", tmp_dir);
    snprintf(bad_r_file, sizeof(bad_r_file), "%s\\test_kg_empty_fields_r.dat", tmp_dir);
#else
    const char *bad_p_file = "/tmp/test_kg_empty_fields_p.dat";
    const char *bad_r_file = "/tmp/test_kg_empty_fields_r.dat";
#endif
    FILE *fp = fopen(bad_p_file, "w");
    if (fp) {
        fprintf(fp, "E01|Empty Gender||1985|0|1|Kept bio\n");
        fprintf(fp, "BAD|   |Male|1985|0|1|Should skip whitespace name\n");
        fclose(fp);
    }
    FILE *fr = fopen(bad_r_file, "w");
    if (fr) fclose(fr);

    FamilyGraph *eg = graph_create();
    bool loaded_e = storage_load(eg, bad_p_file, bad_r_file, err, sizeof(err));
    Person *ep = graph_get_person(eg, "E01");
    TEST_ASSERT(loaded_e && eg->vertex_count == 1, "storage_load validates records and skips invalid rows");
    TEST_ASSERT(ep && ep->birth_year == 1985 && strcmp(ep->bio, "Kept bio") == 0,
                "storage_load preserves empty '||' fields without shifting columns");
    graph_destroy(eg);
    remove(bad_p_file);
    remove(bad_r_file);
}

int main(void) {
    printf("=================================================================\n");
    printf("    KinGraph – Automated C Data Structures & Algorithms Test\n");
    printf("=================================================================\n");

    test_person();
    test_hashmap();
    test_queue();
    test_stack();
    test_graph_and_cycle_detection();
    test_deletion_cascade();
    test_algorithms_and_pathfinding();
    test_persistence();
    test_phase1_and_phase2_fixes();

    printf("\n=================================================================\n");
    printf("  TEST RESULTS: %d Passed, %d Failed\n", g_tests_passed, g_tests_failed);
    printf("=================================================================\n\n");

    return (g_tests_failed == 0) ? 0 : 1;
}

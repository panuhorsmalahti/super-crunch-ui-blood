// The part of super-crunch-ui that is not Blood.
//
// Blood imports land in the wasm module "env", has no mutable globals, and
// moves its buffers. The JS runtime wants imports from "ww", one address for
// the batch header, and memory to write events into. This file provides those
// three things and nothing else. Outside wasm everything here is inert, so
// that the framework's tests run natively.

#include <stddef.h>
#include <stdint.h>

#ifdef __wasm__
#define WW_IMPORT(name) __attribute__((import_module("ww"), import_name(#name)))
#define WW_EXPORT(name) __attribute__((export_name(#name)))

WW_IMPORT(now) extern double ww_import_now(void);
WW_IMPORT(timer_start) extern void ww_import_timer_start(uint32_t id, uint32_t kind, double ms);
WW_IMPORT(timer_stop) extern void ww_import_timer_stop(uint32_t id);
WW_IMPORT(log) extern void ww_import_log(const uint8_t *ptr, size_t len, uint32_t is_error);
WW_IMPORT(js_invoke)
extern uint32_t ww_import_js_invoke(uint32_t op, uint32_t target, const uint8_t *name, size_t name_len,
                                    const uint32_t *args, size_t arg_words, uint32_t *result);
WW_IMPORT(js_copy)
extern void ww_import_js_copy(uint32_t object, uint32_t offset, uint8_t *ptr, size_t len, uint32_t into_js);
WW_IMPORT(worker_start) extern uint32_t ww_import_worker_start(uint32_t entry);

extern void *blood_alloc(size_t bytes, size_t align);
extern void blood_free(void *ptr, size_t bytes);
#else
#include <stdlib.h>
#define WW_EXPORT(name)
static double ww_import_now(void) { return 0.0; }
static void ww_import_timer_start(uint32_t id, uint32_t kind, double ms) { (void)id, (void)kind, (void)ms; }
static void ww_import_timer_stop(uint32_t id) { (void)id; }
static void ww_import_log(const uint8_t *ptr, size_t len, uint32_t is_error) { (void)ptr, (void)len, (void)is_error; }
static uint32_t ww_import_js_invoke(uint32_t op, uint32_t target, const uint8_t *name, size_t name_len,
                                    const uint32_t *args, size_t arg_words, uint32_t *result) {
    (void)op, (void)target, (void)name, (void)name_len, (void)args, (void)arg_words;
    // There is no JS here: every call throws `undefined`, which apps see as
    // an "Unavailable" error.
    result[0] = 0;
    return 1;
}
static void ww_import_js_copy(uint32_t object, uint32_t offset, uint8_t *ptr, size_t len, uint32_t into_js) {
    (void)object, (void)offset, (void)ptr, (void)len, (void)into_js;
}
static uint32_t ww_import_worker_start(uint32_t entry) { (void)entry; return 0; }
static void *blood_alloc(size_t bytes, size_t align) { (void)align; return malloc(bytes); }
static void blood_free(void *ptr, size_t bytes) { (void)bytes; free(ptr); }
#endif

// ---- imports, as functions Blood can name -----------------------------------

double scui_now(void) { return ww_import_now(); }
void scui_timer_start(uint32_t id, uint32_t kind, double ms) { ww_import_timer_start(id, kind, ms); }
void scui_timer_stop(uint32_t id) { ww_import_timer_stop(id); }
void scui_log(const uint8_t *ptr, size_t len, uint32_t is_error) { ww_import_log(ptr, len, is_error); }

// A development build keeps a mirror of the DOM for JS to compare with. The
// build tool turns this on by changing the 0 in the module's data, and takes
// the mirror out of a production build by making this function a constant.
#ifdef __wasm__
static volatile char verify[] = "super-crunch-ui:verify=0";
__attribute__((noinline)) WW_EXPORT(scui_verify) uint32_t scui_verify(void) { return verify[sizeof verify - 2] == '1'; }
#else
uint32_t scui_verify(void) { return 1; }
#endif

// ---- the app's state --------------------------------------------------------

// A handle to the `std.hot` box that holds the model and the runtime between
// calls from JS.
static uint64_t state;
uint64_t scui_state_get(void) { return state; }
void scui_state_set(uint64_t handle) { state = handle; }

// A handle to a second box, which holds the state for the time of a call
// into JS that JS may answer by calling the app.
static uint64_t park;
uint64_t scui_park_get(void) { return park; }
void scui_park_set(uint64_t handle) { park = handle; }

// ---- the batch --------------------------------------------------------------

// Ops address, ops length in words, strings address, strings length in bytes,
// and whether `ww_after_update` should be called. JS reads the address once.
static uint32_t batch[5];

WW_EXPORT(ww_abi) uint32_t ww_abi(void) { return 2; }
WW_EXPORT(ww_batch) const uint32_t *ww_batch(void) { return batch; }

void scui_publish(const uint32_t *ops, size_t ops_len, const uint8_t *strings, size_t strings_len, uint32_t after) {
    batch[0] = (uint32_t)(uintptr_t)ops;
    batch[1] = (uint32_t)ops_len;
    batch[2] = (uint32_t)(uintptr_t)strings;
    batch[3] = (uint32_t)strings_len;
    batch[4] = after;
}

uint32_t scui_published(uint32_t word) { return batch[word]; }

// ---- events -----------------------------------------------------------------

static uint8_t *event;
static size_t event_capacity;

WW_EXPORT(ww_event_buffer) uint8_t *ww_event_buffer(size_t bytes) {
    if (bytes > event_capacity) {
        if (event) blood_free(event, event_capacity);
        event_capacity = bytes < 512 ? 512 : bytes + bytes / 2;
        event = blood_alloc(event_capacity, 8);
    }
    return event;
}

uint32_t scui_event_word(uint32_t index) {
    uint32_t value;
    __builtin_memcpy(&value, event + (size_t)index * 4, 4);
    return value;
}

double scui_event_float(uint32_t at) {
    double value;
    __builtin_memcpy(&value, event + at, 8);
    return value;
}

void scui_event_bytes(uint8_t *to, size_t len, uint32_t at) {
    const uint8_t *from = event + at;
    for (size_t i = 0; i < len; i++) to[i] = from[i];
}

// ---- memory for JS ------------------------------------------------------------

// JS asks for this to write callback arguments and strings into. Blood reads
// them through the functions below, which also free them.
WW_EXPORT(ww_alloc) uint8_t *ww_alloc(size_t bytes) { return blood_alloc(bytes ? bytes : 1, 8); }

static void *grow(void *old, size_t old_bytes, size_t new_bytes, size_t align) {
    uint8_t *to = blood_alloc(new_bytes, align);
    const uint8_t *from = old;
    for (size_t i = 0; i < old_bytes; i++) to[i] = from[i];
    if (old) blood_free(old, old_bytes);
    return to;
}

// ---- names --------------------------------------------------------------------

// JS remembers a name by its address, so each name needs one address for good.
// A short Blood string lives inside the value, wherever that happens to be.

typedef struct {
    const uint8_t *text;
    uint32_t len;
    uint32_t hash;
} Name;

static Name *names;
static uint32_t names_capacity, names_count;

/// Whether two texts of `len` bytes are equal, looking at four or eight bytes
/// at a time. The last look may cover bytes that an earlier one has seen.
static int same(const uint8_t *a, const uint8_t *b, size_t len) {
    if (len >= 8) {
        uint64_t x, y;
        for (size_t i = 0; i + 8 <= len; i += 8) {
            __builtin_memcpy(&x, a + i, 8);
            __builtin_memcpy(&y, b + i, 8);
            if (x != y) return 0;
        }
        __builtin_memcpy(&x, a + len - 8, 8);
        __builtin_memcpy(&y, b + len - 8, 8);
        return x == y;
    }
    if (len >= 4) {
        uint32_t x, y, z, w;
        __builtin_memcpy(&x, a, 4);
        __builtin_memcpy(&y, b, 4);
        __builtin_memcpy(&z, a + len - 4, 4);
        __builtin_memcpy(&w, b + len - 4, 4);
        return x == y && z == w;
    }
    for (size_t i = 0; i < len; i++) {
        if (a[i] != b[i]) return 0;
    }
    return 1;
}

// The names asked for last, by length and first and last letter: a loop
// that draws asks for the same few, many thousands of times.
static const uint8_t *recent[32];
static uint32_t recent_len[32];

static const uint8_t *intern(const uint8_t *text, size_t len) {
    uint32_t slot = len ? ((uint32_t)len ^ text[0] ^ (uint32_t)text[len - 1] << 2) & 31 : 0;
    const uint8_t *known = recent[slot];
    if (known && recent_len[slot] == len && same(known, text, len)) return known;
    uint32_t hash = 2166136261u;
    for (size_t i = 0; i < len; i++) hash = (hash ^ text[i]) * 16777619u;
    if (names_count * 2 >= names_capacity) {
        uint32_t capacity = names_capacity ? names_capacity * 2 : 256;
        Name *table = blood_alloc(capacity * sizeof(Name), 8);
        for (uint32_t i = 0; i < capacity; i++) table[i].text = 0;
        for (uint32_t i = 0; i < names_capacity; i++) {
            if (!names[i].text) continue;
            uint32_t at = names[i].hash & (capacity - 1);
            while (table[at].text) at = (at + 1) & (capacity - 1);
            table[at] = names[i];
        }
        if (names) blood_free(names, names_capacity * sizeof(Name));
        names = table;
        names_capacity = capacity;
    }
    uint32_t at = hash & (names_capacity - 1);
    for (; names[at].text; at = (at + 1) & (names_capacity - 1)) {
        if (names[at].hash != hash || names[at].len != len) continue;
        size_t i = 0;
        while (i < len && names[at].text[i] == text[i]) i++;
        if (i == len) {
            recent[slot] = names[at].text;
            recent_len[slot] = (uint32_t)len;
            return names[at].text;
        }
    }
    uint8_t *copy = blood_alloc(len ? len : 1, 1);
    for (size_t i = 0; i < len; i++) copy[i] = text[i];
    names[at].text = copy;
    names[at].len = (uint32_t)len;
    names[at].hash = hash;
    names_count++;
    recent[slot] = copy;
    recent_len[slot] = (uint32_t)len;
    return copy;
}

uint32_t scui_intern(const uint8_t *text, size_t len) { return (uint32_t)(uintptr_t)intern(text, len); }

// ---- calls into JS ------------------------------------------------------------

// The arguments of the call being made, in the format of `proto.blood`'s
// values. Text is copied here: Blood may move its own copy at any time.
static uint32_t *args;
static size_t args_len, args_capacity;
static uint8_t *texts;
static size_t texts_len, texts_capacity;
// Where `args` holds an offset into `texts` that has to become an address.
static uint32_t *fixes;
static size_t fixes_len, fixes_capacity;
// What JS answered: a tag, padding, and eight bytes.
static uint32_t result[4] __attribute__((aligned(8)));

/// Room for `words` more words of arguments: where to write them.
static uint32_t *room(size_t words) {
    if (args_len + words > args_capacity) {
        size_t capacity = (args_len + words) * 2 + 64;
        args = grow(args, args_capacity * 4, capacity * 4, 8);
        args_capacity = capacity;
    }
    uint32_t *at = args + args_len;
    args_len += words;
    return at;
}

static void push(uint32_t word) { *room(1) = word; }

void scui_arg_reset(void) { args_len = texts_len = fixes_len = 0; }
void scui_arg_word(uint32_t word) { push(word); }

void scui_arg_number(double value) {
    uint32_t *at = room(3);
    at[0] = 5;
    __builtin_memcpy(at + 1, &value, 8);
}

void scui_arg_bigint(int64_t value) {
    uint32_t *at = room(3);
    at[0] = 13;
    __builtin_memcpy(at + 1, &value, 8);
}

void scui_arg_text(const uint8_t *text, size_t len) {
    if (texts_len + len > texts_capacity) {
        size_t capacity = (texts_len + len) * 2 + 64;
        texts = grow(texts, texts_len, capacity, 1);
        texts_capacity = capacity;
    }
    for (size_t i = 0; i < len; i++) texts[texts_len + i] = text[i];
    push(6);
    if (fixes_len == fixes_capacity) {
        size_t capacity = fixes_capacity ? fixes_capacity * 2 : 16;
        fixes = grow(fixes, fixes_capacity * 4, capacity * 4, 4);
        fixes_capacity = capacity;
    }
    fixes[fixes_len++] = (uint32_t)args_len;
    push((uint32_t)texts_len);
    push((uint32_t)len);
    texts_len += len;
}

/// A name that JS may cache: the key of a record.
void scui_arg_name(const uint8_t *text, size_t len) {
    push(14);
    push((uint32_t)(uintptr_t)intern(text, len));
    push((uint32_t)len);
}

/// A typed array over `elements` numbers at `data`. JS copies it unless `kind` says it is a view.
void scui_arg_typed(uint32_t kind, const uint8_t *data, size_t bytes, uint32_t elements) {
    (void)bytes;
    push(10);
    push(kind);
    push((uint32_t)(uintptr_t)data);
    push(elements);
}

static void settle(void) {
    for (size_t i = 0; i < fixes_len; i++) args[fixes[i]] += (uint32_t)(uintptr_t)texts;
    fixes_len = 0;
}

/// Make the call. Returns 1 if JS threw; either way the result can be read below.
uint32_t scui_invoke(uint32_t op, uint32_t target, const uint8_t *name, size_t len) {
    settle();
    return ww_import_js_invoke(op, target, intern(name, len), len, args, args_len, result);
}

/// The address of the one value encoded since the last reset: a callback's answer.
uint32_t scui_arg_finish(void) {
    if (args_len == 0) push(0);
    settle();
    return (uint32_t)(uintptr_t)args;
}

uint32_t scui_result_tag(void) { return result[0]; }
uint32_t scui_result_low(void) { return result[2]; }
uint32_t scui_result_high(void) { return result[3]; }

double scui_result_number(void) {
    double value;
    __builtin_memcpy(&value, &result[2], 8);
    return value;
}

int64_t scui_result_bigint(void) {
    int64_t value;
    __builtin_memcpy(&value, &result[2], 8);
    return value;
}

/// Copy out the text of a string result, and free what JS allocated for it.
void scui_result_text(uint8_t *to, size_t len) {
    uint8_t *from = (uint8_t *)(uintptr_t)result[2];
    for (size_t i = 0; i < len && i < result[3]; i++) to[i] = from[i];
    blood_free(from, result[3] ? result[3] : 1);
    result[0] = 0;
}

/// Make argument `index` of a callback the current result. Returns its tag.
uint32_t scui_raw_load(uint32_t block, uint32_t index) {
    __builtin_memcpy(result, (const uint8_t *)(uintptr_t)block + (size_t)index * 16, 16);
    return result[0];
}

void scui_raw_free(uint32_t block, uint32_t count) {
    if (count) blood_free((void *)(uintptr_t)block, (size_t)count * 16);
}

void scui_copy_from_js(uint32_t object, uint32_t offset, uint8_t *to, size_t len) {
    ww_import_js_copy(object, offset, to, len, 0);
}

void scui_copy_to_js(uint32_t object, uint32_t offset, const uint8_t *from, size_t len) {
    ww_import_js_copy(object, offset, (uint8_t *)(uintptr_t)from, len, 1);
}

uint32_t scui_worker_start(uint32_t entry) { return ww_import_worker_start(entry); }

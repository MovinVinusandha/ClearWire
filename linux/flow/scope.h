/* Shared interfaces preference: main\n or manual\nNAME\n... . Fail closed. */
#include <ctype.h>
#include <stdlib.h>
#include <net/if.h>
#include <string.h>
#include <sys/stat.h>
#include <time.h>
#include "event.h"
static uint64_t monotonic_ns(void) {
    struct timespec time;
    clock_gettime(CLOCK_MONOTONIC, &time);
    return (uint64_t)time.tv_sec * 1000000000 + time.tv_nsec;
}
static int valid_name(const char *name) {
    size_t length = strlen(name);
    if (!length || length >= 16 || !strcmp(name, ".") || !strcmp(name, "..")) return 0;
    for (size_t i = 0; i < length; i++)
        if (!isgraph((unsigned char)name[i]) || strchr("/:\\", name[i])) return 0;
    return 1;
}
static int compare_names(const void *a, const void *b) { return strcmp(a, b); }
static void main_interface(char name[16]) {
    char line[512], device[16];
    unsigned long metric, best = ~0UL, destination, mask, flags;
    FILE *file = fopen("/proc/net/route", "r");
    if (file) {
        while (fgets(line, sizeof(line), file)) {
            if (sscanf(line, "%15s %lx %*x %lx %*u %*u %lu %lx", device,
                       &destination, &flags, &metric, &mask) == 5 && !destination && !mask &&
                (flags & 0x201) == 1 && strcmp(device, "lo") &&
                (metric < best || (metric == best && strcmp(device, name) < 0))) {
                best = metric; strcpy(name, device);
            }
        }
        fclose(file);
    }
    if (*name) return;
    file = fopen("/proc/net/ipv6_route", "r");
    if (file) {
        char dest[33], source[33], gateway[33]; unsigned prefix, source_prefix;
        while (fgets(line, sizeof(line), file)) {
            if (sscanf(line, "%32s %x %32s %x %32s %lx %*x %*x %lx %15s",
                       dest, &prefix, source, &source_prefix, gateway, &metric, &flags, device) == 8 &&
                !strcmp(dest, "00000000000000000000000000000000") && !prefix && !source_prefix &&
                (flags & 0x201) == 1 && strcmp(device, "lo") &&
                (metric < best || (metric == best && strcmp(device, name) < 0))) {
                best = metric; strcpy(name, device);
            }
        }
        fclose(file);
    }
}
static int acknowledge_scope(const struct capture_scope *scope, int error) {
    for (unsigned i = 0; i < (scope->count ? scope->count : 1); i++) {
        struct flow_event event = {};
        event.reserved[0] = (error || scope->error) ? 2 : 1;
        event.reserved[1] = scope->main;
        event.applied_ns = scope->applied_ns;
        event.revision = scope->revision;
        event.netns = scope->netns;
        event.bytes = scope->count;
        if (scope->count) memcpy(event.interface, scope->names[i], 16);
        if (fwrite(&event, sizeof(event), 1, stdout) != 1) return -1;
    }
    return fflush(stdout);
}
static int apply_scope(int map, const char *path, struct capture_scope *applied, int notify) {
    struct capture_scope next = {};
    struct stat netns, pidns;
    if (stat("/proc/self/ns/net", &netns) || stat("/proc/self/ns/pid", &pidns)) return -1;
    next.netns = netns.st_ino; next.pidns_dev = pidns.st_dev; next.pidns_ino = pidns.st_ino;
    char text[2048] = "main\n";
    int invalid = 0;
    if (path) {
        FILE *file = fopen(path, "r");
        if (file) {
            size_t count = fread(text, 1, sizeof(text) - 1, file);
            text[count] = 0;
            invalid = ferror(file) || !feof(file) || memchr(text, 0, count) != NULL;
            fclose(file);
        } else if (errno != ENOENT) invalid = 1;
    }
    invalid |= text[0] == '\n' || strstr(text, "\n\n") != NULL;
    main_interface(next.preferred);
    char *save, *mode = strtok_r(text, "\n", &save), *name;
    if (mode && !strcmp(mode, "main")) {
        next.main = 1;
        invalid |= strtok_r(NULL, "\n", &save) != NULL;
        memcpy(next.names[0], next.preferred, 16);
        next.count = !!next.names[0][0];
    } else if (mode && !strcmp(mode, "manual")) {
        while ((name = strtok_r(NULL, "\n", &save))) {
            if (!valid_name(name) || next.count == 64) { invalid = 1; break; }
            strcpy(next.names[next.count++], name);
        }
        invalid |= !next.count;
        qsort(next.names, next.count, 16, compare_names);
        unsigned unique = 0;
        for (unsigned i = 0; i < next.count; i++) {
            if (!unique || strcmp(next.names[i], next.names[unique - 1])) {
                if (i != unique) memcpy(next.names[unique], next.names[i], 16);
                unique++;
            }
        }
        next.count = unique;
        memset(next.names + unique, 0, (64 - unique) * 16);
    } else invalid = 1;
    /* Hash the same sorted, de-duplicated preference used by the recorder. */
    char canonical[2048];
    size_t length = (size_t)snprintf(canonical, sizeof(canonical), "%s\n", next.main ? "main" : "manual");
    if (!next.main) for (unsigned i = 0; i < next.count; i++)
        length += (size_t)snprintf(canonical + length, sizeof(canonical) - length, "%s\n", next.names[i]);
    next.revision = UINT64_C(14695981039346656037);
    for (const unsigned char *p = (const unsigned char *)canonical; *p; p++)
        next.revision = (next.revision ^ *p) * UINT64_C(1099511628211);

    next.error = invalid;
    if (invalid) { next.count = 0; memset(next.names, 0, sizeof(next.names)); }
    next.applied_ns = applied->applied_ns;
    if (!memcmp(&next, applied, sizeof(next))) return 0;
    next.applied_ns = monotonic_ns();
    __u32 zero = 0;
    if (bpf_map_update_elem(map, &zero, &next, BPF_ANY)) return -1;
    *applied = next;
    if (invalid) fprintf(stderr, "traffic-monitor-flow: invalid interface preference; recording nothing\n");
    return notify ? acknowledge_scope(applied, invalid) : 0;
}

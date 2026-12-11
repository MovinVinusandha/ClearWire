#include <errno.h>
#include <fcntl.h>
#include <inttypes.h>
#include <poll.h>
#include <signal.h>
#include <stdio.h>
#include <unistd.h>
#include <bpf/bpf.h>
#include <bpf/libbpf.h>
#include "event.h"
#include "scope.h"

_Static_assert(sizeof(struct flow_event) == 128, "unexpected pipe record size");

static volatile sig_atomic_t stopping;

static void stop(int signal_number)
{
    (void)signal_number;
    stopping = 1;
}

static int forward(void *context, void *data, size_t size)
{
    (void)context;
    if (size != sizeof(struct flow_event))
        return -EINVAL;
    if (fwrite(data, size, 1, stdout) == 1)
        return 0;
    return errno == EPIPE ? -EPIPE : -EIO;
}

int main(int argc, char **argv)
{
#ifdef CLEARWIRE_INTERFACE_PROBE
    int valid_arguments = argc == 3 || argc == 4;
#else
    int valid_arguments = argc == 4;
#endif
    if (!valid_arguments || isatty(STDOUT_FILENO)) {
        fprintf(stderr, "usage: traffic-monitor-flow BPF_OBJECT CGROUP_DIRECTORY INTERFACE_CONFIG > PIPE\n");
        return 2;
    }
    if (signal(SIGTERM, stop) == SIG_ERR || signal(SIGINT, stop) == SIG_ERR ||
        signal(SIGPIPE, SIG_IGN) == SIG_ERR)
        return 1;

    int group = open(argv[2], O_DIRECTORY | O_RDONLY | O_CLOEXEC);
    if (group < 0) {
        perror(argv[2]);
        return 1;
    }

    struct bpf_object *object = bpf_object__open_file(argv[1], NULL);
    struct bpf_link *links[4] = {};
    struct ring_buffer *ring = NULL;
    int status = 1;
    if (!object || bpf_object__load(object))
        goto done;

    int scope_map = bpf_object__find_map_fd_by_name(object, "selection");
    struct capture_scope applied = {};
    if (scope_map < 0 || apply_scope(scope_map, argc == 4 ? argv[3] : NULL, &applied, 0))
        goto done;
    int events = bpf_object__find_map_fd_by_name(object, "events");
    int dropped = bpf_object__find_map_fd_by_name(object, "dropped");
    if (events < 0 || dropped < 0)
        goto done;
    ring = ring_buffer__new(events, forward, NULL, NULL);
    if (!ring)
        goto done;

    // Attach owner tracking first. Link FDs automatically detach on process exit.
    const char *const names[] = { "remember_owner", "ingress", "egress", "register_device" };
    for (size_t i = 0; i < sizeof(links) / sizeof(links[0]); ++i) {
        struct bpf_program *program = bpf_object__find_program_by_name(object, names[i]);
        if (!program)
            goto done;
        links[i] = i == 3 ? bpf_program__attach(program) : bpf_program__attach_cgroup(program, group);
        if (!links[i])
            goto done;
    }
    if (fputs(FLOW_READY, stdout) == EOF || fflush(stdout)) {
        status = errno == EPIPE ? 0 : 1;
        goto done;
    }

    if (acknowledge_scope(&applied, 0)) goto done;
    __u64 previous = 0, heartbeat = monotonic_ns();
    while (!stopping) {
        struct pollfd output = { .fd = STDOUT_FILENO };
        if (poll(&output, 1, 0) > 0 && output.revents)
            break;
        if (apply_scope(scope_map, argc == 4 ? argv[3] : NULL, &applied, 1))
            goto done;
        if (monotonic_ns() - heartbeat >= 1000000000ULL) {
            if (acknowledge_scope(&applied, 0)) goto done;
            heartbeat = monotonic_ns();
        }
        int result = ring_buffer__poll(ring, 100);
        if (result == -EINTR)
            continue;
        if (result == -EPIPE)
            break;
        if (result < 0)
            goto done;
        if (fflush(stdout)) {
            if (errno == EPIPE)
                break;
            goto done;
        }
        __u32 zero = 0;
        __u64 lost;
        if (bpf_map_lookup_elem(dropped, &zero, &lost))
            goto done;
        if (lost != previous) {
            fprintf(stderr, "traffic-monitor-flow: lost %" PRIu64 " packet events\n",
                    (uint64_t)(lost - previous));
            previous = lost;
        }
    }
    status = 0;
done:
    if (status)
        fprintf(stderr, "traffic-monitor-flow: collection failed\n");
    ring_buffer__free(ring);
    for (size_t i = 0; i < sizeof(links) / sizeof(links[0]); ++i)
        bpf_link__destroy(links[i]);
    bpf_object__close(object);
    close(group);
    return status;
}

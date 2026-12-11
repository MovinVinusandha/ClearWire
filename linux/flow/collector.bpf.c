#include <linux/bpf.h>
#include <linux/in.h>
#include <linux/ip.h>
#include <linux/ipv6.h>
#include <linux/tcp.h>
#include <linux/udp.h>
#include <bpf/bpf_core_read.h>
#include <bpf/bpf_endian.h>
#include <bpf/bpf_helpers.h>
#include <bpf/bpf_tracing.h>
#include "event.h"

/* CO-RE reads only the executable's file identity and the process start time.
 * The executable path is verified in userspace if the process is still visible. */
struct super_block {
    __u32 s_dev;
} __attribute__((preserve_access_index));

struct inode {
    unsigned long i_ino;
    struct super_block *i_sb;
} __attribute__((preserve_access_index));

struct file {
    struct inode *f_inode;
} __attribute__((preserve_access_index));

struct mm_struct {
    struct file *exe_file;
} __attribute__((preserve_access_index));

struct ns_common { unsigned int inum; } __attribute__((preserve_access_index));
struct pid_namespace { struct ns_common ns; } __attribute__((preserve_access_index));
struct upid { int nr; struct pid_namespace *ns; } __attribute__((preserve_access_index));
struct pid { unsigned int level; struct upid numbers[1]; } __attribute__((preserve_access_index));
struct task_struct {
    struct pid *thread_pid;
    struct task_struct *group_leader;
    struct mm_struct *mm;
    __u64 start_boottime;
} __attribute__((preserve_access_index));

/* These CO-RE projections read the device at the packet hook, never a route
 * or socket's local address. Registration gives reused pointers a new lifetime. */
struct net { struct ns_common ns; } __attribute__((preserve_access_index));
struct net_device { struct { struct net *net; } nd_net; char name[16]; } __attribute__((preserve_access_index));
struct sk_buff___device { struct net_device *dev; } __attribute__((preserve_access_index));
struct {
    __uint(type, BPF_MAP_TYPE_HASH); __uint(max_entries, 1);
    __type(key, __u32); __type(value, struct capture_scope);
} selection SEC(".maps");
struct {
    __uint(type, BPF_MAP_TYPE_HASH); __uint(max_entries, 65536);
    __type(key, __u64); __type(value, __u64);
} devices SEC(".maps");
struct {
    __uint(type, BPF_MAP_TYPE_ARRAY); __uint(max_entries, 1);
    __type(key, __u32); __type(value, __u64);
} device_sequence SEC(".maps");
static __always_inline __u64 next_generation(void) {
    __u32 zero = 0; __u64 *sequence = bpf_map_lookup_elem(&device_sequence, &zero);
    return sequence ? __sync_fetch_and_add(sequence, 1) + 1 : 0;
}
SEC("fentry/register_netdevice")
int BPF_PROG(register_device, struct net_device *device) {
    (void)ctx;
    __u64 key = (__u64)device, generation = next_generation();
    if (generation) bpf_map_update_elem(&devices, &key, &generation, BPF_ANY);
    return 0;
}

struct {
    __uint(type, BPF_MAP_TYPE_SK_STORAGE);
    __uint(map_flags, BPF_F_NO_PREALLOC | BPF_F_CLONE);
    __type(key, int);
    __type(value, struct flow_owner);
} owners SEC(".maps");

struct {
    __uint(type, BPF_MAP_TYPE_RINGBUF);
    __uint(max_entries, 1 << 22);
} events SEC(".maps");

struct {
    __uint(type, BPF_MAP_TYPE_ARRAY);
    __uint(max_entries, 1);
    __type(key, __u32);
    __type(value, __u64);
} dropped SEC(".maps");

SEC("cgroup/sock_create")
int remember_owner(struct bpf_sock *sock)
{
    if (sock->protocol == IPPROTO_TCP || sock->protocol == IPPROTO_UDP) {
        struct flow_owner *owner = bpf_sk_storage_get(&owners, sock, 0, BPF_SK_STORAGE_GET_F_CREATE);
        if (owner) {
            struct task_struct *task = bpf_get_current_task_btf();
            struct task_struct *leader = BPF_CORE_READ(task, group_leader);
            struct inode *inode = BPF_CORE_READ(task, mm, exe_file, f_inode);
            __u32 zero = 0;
            struct capture_scope *scope = bpf_map_lookup_elem(&selection, &zero);
            struct pid *pid = BPF_CORE_READ(leader, thread_pid);
            unsigned level = BPF_CORE_READ(pid, level);
            for (unsigned i = 0; i < 32; i++) {
                if (i > level) break;
                struct upid identity;
                bpf_core_read(&identity, sizeof(identity), &pid->numbers[i]);
                if (scope && BPF_CORE_READ(identity.ns, ns.inum) == scope->pidns_ino) {
                    owner->pid = identity.nr;
                    break;
                }
            }
            owner->started_ns = BPF_CORE_READ(leader, start_boottime);
            owner->inode = BPF_CORE_READ(inode, i_ino);
            owner->device = BPF_CORE_READ(inode, i_sb, s_dev);
            bpf_get_current_comm(owner->app, sizeof(owner->app));
        }
    }
    return 1;
}

/* The cgroup SKB hook presents data starting at the IP header. Use skb->len
 * to include payload in a coalesced skb even when its IP length is shorter. */
static __always_inline int account(struct __sk_buff *skb, int received)
{
    struct flow_event event = { .received = received };
    __u32 zero = 0;
    struct capture_scope *scope = bpf_map_lookup_elem(&selection, &zero);
    if (!scope) return 1;
    struct net_device *device = BPF_CORE_READ((struct sk_buff___device *)skb, dev);
    if (!device) return 1;
    event.netns = BPF_CORE_READ(device, nd_net.net, ns.inum);
    if (event.netns != scope->netns) return 1;
    bpf_core_read_str(event.interface, sizeof(event.interface), &device->name);
#ifndef CLEARWIRE_INTERFACE_PROBE
    int selected = 0;
    for (__u32 i = 0; i < 64; i++) {
        if (i >= scope->count) break;
        if (!__builtin_memcmp(event.interface, scope->names[i], 16)) { selected = 1; break; }
    }
    if (!selected) return 1;
#endif
    event.observed_ns = bpf_ktime_get_ns();
    event.applied_ns = scope->applied_ns;
    event.revision = scope->revision;
    event.reserved[1] = !__builtin_memcmp(event.interface, scope->preferred, 16);
    event.ifindex = skb->ifindex;
    __u64 device_key = (__u64)device;
    __u64 *generation = bpf_map_lookup_elem(&devices, &device_key);
    if (!generation) {
        __u64 fresh = next_generation();
        bpf_map_update_elem(&devices, &device_key, &fresh, BPF_NOEXIST);
        generation = bpf_map_lookup_elem(&devices, &device_key);
    }
    if (!generation || !*generation) return 1;
    event.generation = *generation;

    __u32 offset;
    __u8 first;
    if (bpf_skb_load_bytes(skb, 0, &first, sizeof(first)))
        return 1;

    event.version = first >> 4;
    if (event.version == 4) {
        struct iphdr ip;
        if (bpf_skb_load_bytes(skb, 0, &ip, sizeof(ip)) ||
            (bpf_ntohs(ip.frag_off) & 0x3fff) || ip.ihl < 5)
            return 1;
        __be32 remote = received ? ip.saddr : ip.daddr;
        __builtin_memcpy(event.address, &remote, sizeof(remote));
        event.protocol = ip.protocol;
        offset = ip.ihl * 4;
    } else if (event.version == 6) {
        struct ipv6hdr ip;
        if (bpf_skb_load_bytes(skb, 0, &ip, sizeof(ip)))
            return 1;
        if (received)
            __builtin_memcpy(event.address, &ip.saddr, sizeof(event.address));
        else
            __builtin_memcpy(event.address, &ip.daddr, sizeof(event.address));
        if (event.address[0] == 0xfe && (event.address[1] & 0xc0) == 0x80)
            event.scope = received ? skb->ingress_ifindex : skb->ifindex;
        event.protocol = ip.nexthdr;
        offset = sizeof(ip);
        for (int i = 0; i < 6; i++) {
            __u8 ext[4];
            switch (event.protocol) {
            case IPPROTO_HOPOPTS:
            case IPPROTO_ROUTING:
            case IPPROTO_DSTOPTS:
            case IPPROTO_AH:
            case IPPROTO_FRAGMENT:
                if (bpf_skb_load_bytes(skb, offset, ext, sizeof(ext)))
                    return 1;
                if (event.protocol == IPPROTO_FRAGMENT) {
                    if (ext[2] || (ext[3] & 0xf9))
                        return 1;
                    offset += 8;
                } else if (event.protocol == IPPROTO_AH) {
                    offset += (ext[1] + 2) * 4;
                } else {
                    offset += (ext[1] + 1) * 8;
                }
                event.protocol = ext[0];
                continue;
            }
            break;
        }
    } else {
        return 1;
    }

    if (event.protocol == IPPROTO_TCP) {
        struct tcphdr tcp;
        if (bpf_skb_load_bytes(skb, offset, &tcp, sizeof(tcp)) || tcp.doff < 5)
            return 1;
        event.port = received ? tcp.source : tcp.dest;
        offset += tcp.doff * 4;
    } else if (event.protocol == IPPROTO_UDP) {
        struct udphdr udp;
        if (bpf_skb_load_bytes(skb, offset, &udp, sizeof(udp)))
            return 1;
        event.port = received ? udp.source : udp.dest;
        offset += sizeof(udp);
    } else {
        return 1;
    }

    if (offset >= skb->len)
        return 1;
    event.bytes = skb->len - offset;

    struct bpf_sock *sock = skb->sk;
    if (!sock)
        return 1;
    sock = bpf_sk_fullsock(sock);
    if (!sock || sock->protocol != event.protocol)
        return 1;
    struct flow_owner *owner = bpf_sk_storage_get(&owners, sock, 0, 0);
    if (owner)
        event.owner = *owner;

    if (bpf_ringbuf_output(&events, &event, sizeof(event), 0)) {
        __u32 zero = 0;
        __u64 *lost = bpf_map_lookup_elem(&dropped, &zero);
        if (lost)
            __sync_fetch_and_add(lost, 1);
    }
    return 1;
}

SEC("cgroup_skb/ingress")
int ingress(struct __sk_buff *skb)
{
    return account(skb, 1);
}

SEC("cgroup_skb/egress")
int egress(struct __sk_buff *skb)
{
    return account(skb, 0);
}

char LICENSE[] SEC("license") = "GPL";

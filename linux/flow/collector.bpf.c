#include <linux/bpf.h>
#include <linux/in.h>
#include <linux/ip.h>
#include <linux/ipv6.h>
#include <linux/tcp.h>
#include <linux/udp.h>
#include <bpf/bpf_endian.h>
#include <bpf/bpf_helpers.h>
#include "event.h"

struct owner {
    char app[16];
};

struct {
    __uint(type, BPF_MAP_TYPE_SK_STORAGE);
    __uint(map_flags, BPF_F_NO_PREALLOC | BPF_F_CLONE);
    __type(key, int);
    __type(value, struct owner);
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
        struct owner *owner = bpf_sk_storage_get(&owners, sock, 0, BPF_SK_STORAGE_GET_F_CREATE);
        if (owner)
            bpf_get_current_comm(owner->app, sizeof(owner->app));
    }
    return 1;
}

/* The cgroup SKB hook presents data starting at the IP header. Use skb->len
 * to include payload in a coalesced skb even when its IP length is shorter. */
static __always_inline int account(struct __sk_buff *skb, int received)
{
    struct flow_event event = { .received = received };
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
    struct owner *owner = bpf_sk_storage_get(&owners, sock, 0, 0);
    if (owner)
        __builtin_memcpy(event.app, owner->app, sizeof(event.app));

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

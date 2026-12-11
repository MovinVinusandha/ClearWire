#ifndef CLEARWIRE_FLOW_EVENT_H
#define CLEARWIRE_FLOW_EVENT_H
/* Native-endian pipe format. Addresses and ports remain in network order. */
struct flow_owner {
    __u64 started_ns;
    __u64 inode;
    __u32 pid;
    __u32 device;
    char app[16];
};

struct flow_event {
    __u8 address[16];
    struct flow_owner owner;
    __u32 bytes;
    __u32 scope;
    __u16 port;
    __u8 version;
    __u8 protocol;
    __u8 received;
    __u8 reserved[3];
    __u64 observed_ns;
    __u64 generation;
    __u64 applied_ns;
    __u64 revision;
    __u32 netns;
    __u32 ifindex;
    char interface[16];
};

struct capture_scope {
    __u64 applied_ns;
    __u64 revision;
    __u64 pidns_dev;
    __u64 pidns_ino;
    __u32 netns;
    __u32 count;
    __u32 main;
    __u32 error;
    char preferred[16];
    char names[64][16];
};

#ifdef CLEARWIRE_INTERFACE_PROBE
#define FLOW_READY "TPROBE2\r\n"
#else
#define FLOW_READY "TFLOW3\r\n"
#endif

#endif

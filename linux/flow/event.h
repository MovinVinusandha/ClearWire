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
};

#define FLOW_READY "TFLOW2\r\n"

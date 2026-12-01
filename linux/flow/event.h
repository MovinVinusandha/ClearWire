/* Native-endian pipe format. Addresses and ports remain in network order. */
struct flow_event {
    __u8 address[16];
    char app[16];
    __u32 bytes;
    __u32 scope;
    __u16 port;
    __u8 version;
    __u8 protocol;
    __u8 received;
    __u8 reserved[3];
};

#define FLOW_READY "TFLOW1\r\n"

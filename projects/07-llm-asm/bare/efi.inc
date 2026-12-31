/* x64 UEFI 2.x entry. Only the documented table slots used here are named.
   Loader memory is allocated before the final map/ExitBootServices handoff.
   QEMU fw_cfg supplies two explicitly named, read-only data items. */
int _fltused;
typedef uint64_t Status;
typedef struct {
    uint8_t header_and_priority[40];
    Status (*allocate)(U, U, size_t, uint64_t *);
    void *free_pages;
    Status (*map)(size_t *, void *, size_t *, size_t *, U *);
    void *slots[21];
    Status (*exit_boot)(void *, size_t);
} BootServices;
typedef struct {
    uint8_t header_and_console[96];
    BootServices *boot;
} SystemTable;
_Static_assert(offsetof(BootServices, allocate)==40 && offsetof(BootServices, map)==56 &&
               offsetof(BootServices, exit_boot)==232 && offsetof(SystemTable, boot)==96,
               "UEFI x64 service offsets");

typedef struct {
    uint32_t bytes;
    uint16_t selector, reserved;
    char name[56];
} FileEntry;

static void select_item(uint16_t index) {
    __asm__ volatile("outw %0, %w1" :: "a"(index), "d"(0x510));
}
static void read_item(void *data, size_t count) {
    uint8_t *out=data;
    for (size_t i=0;i<count;i++)
        __asm__ volatile("inb %w1, %0" : "=a"(out[i]) : "d"(0x511));
}
static void read_model(FileEntry file, uint64_t where) {
    // Submit a read-only fw_cfg transaction. The transport is big-endian.
    volatile struct {uint32_t control, size; uint64_t address;} request = {
        __builtin_bswap32(((U)file.selector << 16) | 10u),
        __builtin_bswap32(file.bytes), __builtin_bswap64(where)
    };
    uintptr_t address=(uintptr_t)&request;
    __asm__ volatile("outl %0,%w1" :: "a"(__builtin_bswap32((U)(address>>32))),"d"(0x514) : "memory");
    __asm__ volatile("outl %0,%w1" :: "a"(__builtin_bswap32((U)address)), "d"(0x518) : "memory");
    while (__builtin_bswap32(request.control)&~1u) __asm__ volatile("pause");
    if (request.control) fail("firmware model read");
}

static char parameters[12288];
static uint64_t memory_map[16384];
// Retain an ordinary image relocation for firmware loading at a different base.
static void (*volatile run_decoder)(uintptr_t, uintptr_t, const char *) = infer;

Status efi_main(void *image, SystemTable *system) {
    print("AKQ UEFI x64\n");
    U features, count;
    FileEntry weights={0}, args={0};
    select_item(1);
    read_item(&features,sizeof(features));
    if (!(features&2)) fail("QEMU fw_cfg DMA required");
    select_item(0x19);
    read_item(&count,sizeof(count));
    count=__builtin_bswap32(count);
    if (count>16384) fail("firmware directory too large");
    for (U i=0;i<count;i++) {
        FileEntry file;
        read_item(&file,sizeof(file));
        file.bytes=__builtin_bswap32(file.bytes);
        file.selector=__builtin_bswap16(file.selector);
        if (!memcmp(file.name,"opt/akuya/gguf",sizeof("opt/akuya/gguf"))) weights=file;
        if (!memcmp(file.name,"opt/akuya/args",sizeof("opt/akuya/args"))) args=file;
    }
    if (!weights.bytes || !args.bytes || args.bytes>=sizeof(parameters))
        fail("expected opt/akuya/gguf and opt/akuya/args");
    select_item(args.selector);
    read_item(parameters,args.bytes);
    parameters[args.bytes]=0;
    const char *p=argument(parameters,"work=");
    U mib=decimal(&p);
    if (mib<16 || mib>2048) fail("bad workspace size");
    uint64_t allocation=0;
    size_t pages=((size_t)weights.bytes + 4095)/4096 + ((size_t)mib<<8);
    BootServices *boot=system->boot;
    // AllocateAnyPages, EfiLoaderData.
    if (boot->allocate(0,2,pages,&allocation)) fail("UEFI page allocation failed");
    read_model(weights,allocation);
    limit=allocation+pages*4096;
    size_t bytes=sizeof(memory_map), key=0, descriptor=0;
    U revision=0;
    if (boot->map(&bytes,memory_map,&key,&descriptor,&revision)) fail("UEFI memory map failed");
    if (boot->exit_boot(image,key)) fail("UEFI handoff failed");
    __asm__ volatile("cli; cld; fninit" ::: "memory");
    print("ExitBootServices OK\n");
    run_decoder(allocation,allocation+weights.bytes,parameters);
    return 0;
}

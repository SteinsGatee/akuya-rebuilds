// SPDX-License-Identifier: GPL-2.0
/* Per-session guest storage. Names are keys, never host paths. An unlinked
   file remains usable until its last open description is closed. */
enum { DW_WRITE=1, DW_RDWR=2, DW_APPEND=8, DW_CREAT=0x200, DW_TRUNC=0x400, DW_EXCL=0x800 };

static int find_node(struct dw_task *task, const char *name)
{
    unsigned int i;
    for (i=0; i<DW_FILES; i++)
        if (task->files[i].name[0] && !strcmp(task->files[i].name, name))
            return (int)i;
    return -1;
}

static int free_fd(struct dw_task *task)
{
    int i;
    for (i=3; i<DW_DESCRIPTORS; i++)
        if (!task->descriptors[i]) return i;
    return -1;
}

static int filename(struct dw_frame *f, dw_long where, const char **out)
{
    char *start = guest(f, where, 1);
    const char *end;
    if (!start) return D_EFAULT;
    end = memchr(start, 0, sizeof(f->mem) - where);
    if (!end) return D_EFAULT;
    if (end == start) return D_ENOENT;
    if ((size_t)(end - start) >= sizeof(((struct dw_node *)0)->name)) return D_ENAMETOOLONG;
    *out = start;
    return 0;
}

static void close_file(struct dw_task *task, unsigned int fd)
{
    struct dw_open_file *of = &task->opened[task->descriptors[fd]-1];
    task->descriptors[fd] = 0;
    if (!--of->refs)
        task->files[of->node].refs--;
}

static dw_word named_file(struct dw_task *task, struct dw_frame *f, int op, dw_long *result)
{
    const char *path, *target;
    dw_word flags = f->x[1];
    struct dw_node *node;
    int fd, slot, found, status = filename(f, f->x[0], &path);
    if (status) return status;
    found = find_node(task, path);
    if (found < 0 && (op != 5 || !(flags & DW_CREAT))) return D_ENOENT;
    if (op == 33) return (flags & 1) ? D_EPERM : 0;  /* access: no execute */
    if (op == 10) { task->files[found].name[0] = 0; return 0; }
    if (op == 128) {
        int old;
        status = filename(f, f->x[1], &target);
        if (status) return status;
        old = find_node(task, target);
        if (old >= 0) task->files[old].name[0] = 0;
        memcpy(task->files[found].name, target, strlen(target)+1);
        return 0;
    }
    if ((flags & 3) == 3 || ((flags & DW_TRUNC) && !(flags & 3))) return D_EINVAL;
    if (found >= 0 && (flags & (DW_EXCL|DW_CREAT)) == (DW_EXCL|DW_CREAT)) return D_EEXIST;
    fd = free_fd(task);
    if (fd < 0) return D_EMFILE;
    for (slot=0; slot<DW_DESCRIPTORS; slot++)
        if (!task->opened[slot].refs) break;
    if (slot == DW_DESCRIPTORS) return D_EMFILE;
    if (found < 0) {
        for (found=0; found<DW_FILES; found++)
            if (!task->files[found].name[0] && !task->files[found].refs) break;
        if (found == DW_FILES) return D_ENOSPC;
        node = &task->files[found];
        memset(node, 0, sizeof(*node));
        memcpy(node->name, path, strlen(path)+1);
    }
    node = &task->files[found];
    if (flags & DW_TRUNC) node->size = 0;
    node->refs++;
    task->opened[slot] = (struct dw_open_file){found, flags, 0, 1};
    task->descriptors[fd] = slot+1;
    *result = fd;
    return 0;
}

static dw_word filesystem(struct dw_task *task, struct dw_frame *f, int op, dw_long *result)
{
    dw_long fd = f->x[0], arg = f->x[1], size = f->x[2];
    struct dw_open_file *of;
    struct dw_node *node;
    void *ptr;
    if (op == 5 || op == 10 || op == 33 || op == 128)
        return named_file(task, f, op, result);
    if (fd >= DW_DESCRIPTORS || !task->descriptors[fd]) return D_EBADF;
    of = &task->opened[task->descriptors[fd]-1];
    node = &task->files[of->node];
    switch (op) {
    case 6: close_file(task, fd); return 0;
    case 41: case 90: {
        int slot;
        if (op == 90 && (arg < 3 || arg >= DW_DESCRIPTORS)) return D_EBADF;
        slot = op == 90 ? (int)arg : free_fd(task);
        if (slot < 0) return D_EMFILE;
        if ((dw_long)slot != fd) {
            if (task->descriptors[slot]) close_file(task, slot);
            task->descriptors[slot] = task->descriptors[fd];
            of->refs++;
        }
        *result = slot;
        return 0;
    }
    case 92:
        if (arg != 3) return D_EINVAL;
        *result = of->flags & (3|DW_APPEND);
        return 0;
    case 95: return 0;
    case 199: {
        dw_word base;
        long long offset = (long long)arg;
        if (size > 2) return D_EINVAL;
        base = size == 2 ? node->size : size == 1 ? of->position : 0;
        if (offset < -(long long)base || offset > (long long)DW_FILE_MAX-base)
            return D_EINVAL;
        *result = of->position = base + offset;
        return 0;
    }
    case 201:
        if (!(of->flags & 3)) return D_EBADF;
        if (arg > DW_FILE_MAX) return D_EFBIG;
        if (arg > node->size) memset(node->data + node->size, 0, arg-node->size);
        node->size = arg;
        return 0;
    case 3:
        if ((of->flags & 3) == DW_WRITE) return D_EBADF;
        if (!size || of->position >= node->size) return 0;
        if (size > node->size - of->position) size = node->size - of->position;
        ptr = guest(f, arg, size);
        if (!ptr) return D_EFAULT;
        memcpy(ptr, node->data+of->position, size);
        break;
    case 4:
        if (!(of->flags & 3)) return D_EBADF;
        if (!size) return 0;
        if (of->flags & DW_APPEND) of->position=node->size;
        if (size > DW_FILE_MAX - of->position) return D_EFBIG;
        ptr = guest(f, arg, size);
        if (!ptr) return D_EFAULT;
        if (of->position > node->size)
            memset(node->data + node->size, 0, of->position-node->size);
        memcpy(node->data+of->position, ptr, size);
        if (of->position+size > node->size) node->size = of->position+size;
        break;
    default: return D_ENOSYS;
    }
    *result = size;
    of->position += size;
    return 0;
}

/* The caller's emulator owns the physical pages. Its guest region table is
   maintained here so user mode and the Linux module agree on addresses. */
static dw_word vm_request(struct dw_task *task, struct dw_frame *f, int op, dw_word page_size)
{
    dw_long *x = f->x;
    dw_long start = 0x300000000ULL, address = x[1];
    dw_word n;
    unsigned int i;
    if (x[0]!=DW_TASK) return K_TASK;
    if (!x[2] || x[2]>DW_VM_BUDGET) return K_ARGUMENT;
    n = (dw_word)((x[2] + page_size-1) & ~((dw_long)page_size-1));
    if (op==-10 || op==-15) {
        void *dest = guest(f, x[1], sizeof(dw_long));
        dw_long where = start;
        dw_word protection = op==-10 ? 3 : x[5];
        unsigned int slot = DW_REGIONS;
        if (!dest || (op==-10 ? x[3]!=1 : (x[3] || x[4]!=1 || x[5]>3))) return K_ARGUMENT;
        for (i=0; i<DW_REGIONS; i++)
            if (!task->regions[i].bytes) { slot=i; break; }
        if (slot==DW_REGIONS) return K_NO_SPACE;
        /* First-fit placement, restarting only when an occupied range overlaps. */
        for (i=0; i<DW_REGIONS;) {
            struct dw_region *r=&task->regions[i++];
            if (r->bytes && where < r->address+r->bytes && r->address < where+n) {
                where = r->address+r->bytes;
                i=0;
            }
        }
        if (where+n>start+DW_VM_BUDGET) return K_NO_SPACE;
        task->regions[slot]=(struct dw_region){where,n,protection,3};
        memcpy(dest,&where,sizeof(where));
        f->mapped_size=n;
        return 0;
    }
    for (i=0; i<DW_REGIONS; i++) {
        struct dw_region *r=&task->regions[i];
        if (r->address!=address || r->bytes!=n) continue;
        if (op==-12) {
            memset(r,0,sizeof(*r));
        } else {
            if (x[4] & ~(dw_long)r->maximum) return K_PROTECTION;
            if (x[3]) r->maximum=x[4];
            r->protection=x[4];
        }
        f->mapped_size=n;
        return 0;
    }
    return K_ADDRESS;
}

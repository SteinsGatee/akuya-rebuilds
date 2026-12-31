ifneq ($(KERNELRELEASE),)
obj-m := aknv.o akgpu.o
else
KDIR ?= /lib/modules/$(shell uname -r)/build
CFLAGS ?= -std=c11 -O2 -Wall -Wextra -Werror
DRIVER = compute/akcuda.c compute/ptx.c
HEADERS = compute/akcuda.h compute/ptx.h queue.h queue.inc
ifeq ($(shell uname -s),Darwin)
LIB = build/libakcuda.dylib
SHARED = -dynamiclib -Wl,-install_name,@rpath/libakcuda.dylib
SEARCH = -Wl,-rpath,@loader_path
else
LIB = build/libakcuda.so
SHARED = -shared
SEARCH = -Wl,-rpath,'$$ORIGIN'
endif

.PHONY: all module clean gpu-test
all: build/workload build/check
$(LIB): $(DRIVER) $(HEADERS)
	mkdir -p build
	$(CC) $(CFLAGS) -fPIC $(SHARED) $(DRIVER) -o $@ -lm
build/workload: compute/workload.c $(LIB)
	$(CC) $(CFLAGS) $< -Lbuild -lakcuda $(SEARCH) -o $@
build/check: compute/check.c $(LIB)
	$(CC) $(CFLAGS) $< -Lbuild -lakcuda $(SEARCH) -o $@
gpu-test:
	mkdir -p build
	$(CC) $(CFLAGS) -DHARDWARE compute/workload.c -l:libcuda.so.1 -o build/workload-cuda
	./build/workload-cuda
module:
	$(MAKE) -C "$(KDIR)" M="$(CURDIR)" modules
clean:
	$(RM) build/check build/workload build/workload-cuda $(LIB)
	if [ -f akgpu.mod ]; then $(MAKE) -C "$(KDIR)" M="$(CURDIR)" clean; fi
endif

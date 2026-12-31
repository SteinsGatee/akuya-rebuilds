ifneq ($(KERNELRELEASE),)
obj-m := aknv.o akgpu.o
else
KDIR ?= /lib/modules/$(shell uname -r)/build
CFLAGS ?= -std=c11 -O2 -Wall -Wextra -Werror
DRIVER = compute/akcuda.c compute/ptx.c
HEADERS = compute/akcuda.h compute/ptx.h queue.h queue.inc
ifeq ($(shell uname -s),Darwin)
LIB = build/libakcuda.dylib
EXTRA = build/metal.o
PLATFORM = -DAK_METAL -framework Metal -framework Foundation
SHARED = -dynamiclib -Wl,-install_name,@rpath/libakcuda.dylib
SEARCH = -Wl,-rpath,@loader_path
else
LIB = build/libakcuda.so
SHARED = -shared
SEARCH = -Wl,-rpath,'$$ORIGIN'
endif

.PHONY: all module clean gpu-test metal-test
all: build/workload build/check
build/metal.o: compute/metal.m compute/metal.h $(HEADERS)
	mkdir -p build
	clang $(CFLAGS) -fPIC -fobjc-arc -c compute/metal.m -o $@
$(LIB): $(DRIVER) $(HEADERS) $(EXTRA)
	mkdir -p build
	$(CC) $(CFLAGS) -fPIC $(SHARED) $(DRIVER) $(EXTRA) $(PLATFORM) -o $@ -lm
build/workload: compute/workload.c $(LIB)
	$(CC) $(CFLAGS) $< -Lbuild -lakcuda $(SEARCH) -o $@
build/check: compute/check.c $(LIB)
	$(CC) $(CFLAGS) $< -Lbuild -lakcuda $(SEARCH) -o $@
metal-test: all
	./build/workload --metal
	./build/check --metal
gpu-test:
	mkdir -p build
	$(CC) $(CFLAGS) -DHARDWARE compute/workload.c -l:libcuda.so.1 -o build/workload-cuda
	./build/workload-cuda
module:
	$(MAKE) -C "$(KDIR)" M="$(CURDIR)" modules
clean:
	$(RM) build/check build/workload build/workload-cuda build/metal.o $(LIB)
	if [ -f akgpu.mod ]; then $(MAKE) -C "$(KDIR)" M="$(CURDIR)" clean; fi
endif

// Linux launcher for the gallery image. The container cannot create nested
// namespaces. Apply the file and syscall policies BEFORE opening any media.
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <linux/capability.h>
#include <linux/landlock.h>
#include <sched.h>
#include <seccomp.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/prctl.h>
#include <sys/syscall.h>
#include <unistd.h>

// Debian 12 build headers may predate Landlock ABI 3. Unsupported kernels
// will reject the ruleset, which must prevent the tool from starting.
#ifndef LANDLOCK_ACCESS_FS_TRUNCATE
#define LANDLOCK_ACCESS_FS_TRUNCATE (1ULL << 14)
#endif

static void fail(const char *stage) {
    fprintf(stderr, "animation-sandbox: %s\n", stage);
    exit(125);
}

static void allow_path(int rules, const char *path, unsigned long long access) {
    int fd = open(path, O_PATH | O_CLOEXEC);
    if (fd < 0) fail("open rule path");
    struct landlock_path_beneath_attr rule = {.allowed_access = access, .parent_fd = fd};
    if (syscall(SYS_landlock_add_rule, rules, LANDLOCK_RULE_PATH_BENEATH, &rule, 0))
        fail("landlock_add_rule");
    close(fd);
}

static void restrict_files(const char *tool, int encode) {
    struct landlock_ruleset_attr policy = {
        .handled_access_fs = (LANDLOCK_ACCESS_FS_TRUNCATE << 1) - 1
    };
    int rules = syscall(SYS_landlock_create_ruleset, &policy, sizeof(policy), 0);
    if (rules < 0) fail("landlock_create_ruleset");
    allow_path(rules, tool, LANDLOCK_ACCESS_FS_EXECUTE | LANDLOCK_ACCESS_FS_READ_FILE);
    allow_path(rules, "/usr/lib", LANDLOCK_ACCESS_FS_READ_FILE);
#if defined(__x86_64__)
    allow_path(rules, "/lib64/ld-linux-x86-64.so.2", LANDLOCK_ACCESS_FS_EXECUTE);
#elif defined(__aarch64__)
    allow_path(rules, "/lib/ld-linux-aarch64.so.1", LANDLOCK_ACCESS_FS_EXECUTE);
#endif
    allow_path(rules, "/etc/ld.so.cache", LANDLOCK_ACCESS_FS_READ_FILE);
    allow_path(rules, "input", LANDLOCK_ACCESS_FS_READ_FILE);
    if (encode) {
        // MP4 faststart rereads the preview before moving its index.
        allow_path(rules, "hover.mp4", LANDLOCK_ACCESS_FS_READ_FILE |
            LANDLOCK_ACCESS_FS_WRITE_FILE | LANDLOCK_ACCESS_FS_TRUNCATE);
        allow_path(rules, "cover.jpg", LANDLOCK_ACCESS_FS_WRITE_FILE | LANDLOCK_ACCESS_FS_TRUNCATE);
    }
    if (syscall(SYS_landlock_restrict_self, rules, 0)) fail("landlock_restrict_self");
    close(rules);
}

static void restrict_syscalls(void) {
    // Default deny, including sockets, signals to other processes, ptrace,
    // namespace changes and filesystem metadata mutations.
    scmp_filter_ctx filter = seccomp_init(SCMP_ACT_ERRNO(EPERM));
    if (!filter) fail("seccomp_init");
    const int allowed[] = {
        SCMP_SYS(execve), SCMP_SYS(exit), SCMP_SYS(exit_group),
        SCMP_SYS(openat), SCMP_SYS(close), SCMP_SYS(read), SCMP_SYS(write),
        SCMP_SYS(readv), SCMP_SYS(writev), SCMP_SYS(pread64), SCMP_SYS(lseek),
        SCMP_SYS(fstat), SCMP_SYS(newfstatat), SCMP_SYS(statx), SCMP_SYS(fcntl),
        SCMP_SYS(faccessat), SCMP_SYS(readlinkat), SCMP_SYS(getcwd),
        SCMP_SYS(mmap), SCMP_SYS(munmap), SCMP_SYS(mprotect), SCMP_SYS(madvise),
        SCMP_SYS(mremap), SCMP_SYS(brk), SCMP_SYS(getrandom), SCMP_SYS(sysinfo),
        SCMP_SYS(getpid), SCMP_SYS(gettid), SCMP_SYS(getuid), SCMP_SYS(geteuid),
        SCMP_SYS(getgid), SCMP_SYS(getegid), SCMP_SYS(uname), SCMP_SYS(getrusage),
        SCMP_SYS(rt_sigaction), SCMP_SYS(rt_sigprocmask), SCMP_SYS(rt_sigreturn),
        SCMP_SYS(sigaltstack), SCMP_SYS(set_tid_address), SCMP_SYS(set_robust_list),
        SCMP_SYS(rseq), SCMP_SYS(futex), SCMP_SYS(sched_getaffinity), SCMP_SYS(sched_yield),
        SCMP_SYS(clock_gettime), SCMP_SYS(clock_nanosleep), SCMP_SYS(gettimeofday),
#if defined(__x86_64__)
        SCMP_SYS(arch_prctl), SCMP_SYS(access), SCMP_SYS(readlink), SCMP_SYS(poll),
#endif
    };
    for (size_t i = 0; i < sizeof(allowed) / sizeof(allowed[0]); i++)
        if (seccomp_rule_add(filter, SCMP_ACT_ALLOW, allowed[i], 0)) fail("syscall rule");
    // Permit only pthread creation. glibc falls back to clone on ENOSYS.
    if (seccomp_rule_add(filter, SCMP_ACT_ERRNO(ENOSYS), SCMP_SYS(clone3), 0) ||
        seccomp_rule_add(filter, SCMP_ACT_ALLOW, SCMP_SYS(clone), 1,
            SCMP_A0(SCMP_CMP_MASKED_EQ, CLONE_THREAD, CLONE_THREAD)) ||
        seccomp_rule_add(filter, SCMP_ACT_ALLOW, SCMP_SYS(prlimit64), 2,
            SCMP_A0(SCMP_CMP_EQ, 0, 0), SCMP_A2(SCMP_CMP_EQ, 0, 0)) ||
        seccomp_load(filter)) fail("seccomp_load");
    seccomp_release(filter);
}

int main(int argc, char **argv) {
    if (argc < 2) fail("missing tool");
    int encode = strcmp(argv[1], "ffmpeg") == 0;
    if (!encode && strcmp(argv[1], "ffprobe") != 0) fail("invalid tool");
    const char *tool = encode ? "/usr/bin/ffmpeg" : "/usr/bin/ffprobe";
    struct __user_cap_header_struct header = {.version = _LINUX_CAPABILITY_VERSION_3};
    struct __user_cap_data_struct caps[2] = {0};
    if (prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) || syscall(SYS_capset, &header, caps))
        fail("drop privileges");
    restrict_files(tool, encode);
    restrict_syscalls();
    execv(tool, argv + 1);
    fail("exec");
}

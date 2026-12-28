// gcc -O2 -fno-plt -fcf-protection=none -fno-asynchronous-unwind-tables -shared -nostdlib -Wl,-z,noseparate-code,--build-id=none,-e,first jumps.c -o jumps.so
#define API __attribute__((noinline, visibility("protected")))
int puts(const char *);
API void first(void) {}
API int say(const char *text) { return puts(text); }
API int twice(int n) { return n * n + 3; }
API int pick(int n, const char *text) { if (n > 4) return say(text); if (n < 0) say("less"); return twice(n + 1); }
API int loop(int n) { return n > 9 ? n : loop(twice(n)); }

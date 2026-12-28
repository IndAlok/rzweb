// gcc -g -c -fno-asynchronous-unwind-tables -fcf-protection=none -ffile-prefix-map=$PWD=. callbacks.c
typedef int (*handler_t)(int code);
struct item { int size; };
struct operations {
	int (*open)(const char *path, int flags);
	void (*close)(void);
	struct item *(*find)(struct item *from, unsigned long at);
	int (*table[4])(struct operations *self, int);
	int (**chain)(char);
	int (*(*pick)(int which))(int code);
	handler_t handler;
	void *data;
	int (*const fixed)(int);
	int (*write)(int fd, ...);
};
union action { void (*simple)(int); void (*full)(int, void *, struct item *); long flags; };
struct holder {
	struct { int (*inside)(int); int count; } part;
	union { int number; int (*run)(void); };
	unsigned kind : 3, : 2, mode : 5;
	int (*last)(union action *);
	int tail[];
};
struct packed { char tag; int (*call)(short); } __attribute__((packed));
enum level { LOW = -2, MID = 0, HIGH = 7 };
enum wide { FIRST = 1, LAST = 0x1234567890 };
enum huge { TOP = 0xfffffffffffffffe };
struct sized { enum level level; enum wide wide; enum huge huge; char end; };
struct operations operations; union action action; struct holder holder; struct packed packed; struct sized sized;
int main(void) { return 0; }

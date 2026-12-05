// g++ -g -c -fno-asynchronous-unwind-tables -fcf-protection=none -ffile-prefix-map=$PWD=. virtual.cpp
struct shape { virtual int area() const; virtual ~shape(); int id; int (*callback)(shape &, int); int (shape::*method)(int); int shape::*field; };
struct square : shape { int side; int area() const override; bool (*accept)(const square *); };
enum class color : unsigned char { red, green = 200 };
struct painted : virtual shape { color paint; void (*done)(painted *&&); };
namespace space { struct inner { void (*call)(inner); }; }
int square::area() const { return side * side; }
int shape::area() const { return id; }
shape::~shape() {}
square one; painted two; space::inner three; color four;

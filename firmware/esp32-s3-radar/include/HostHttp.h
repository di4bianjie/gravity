#pragma once
#include <cstddef>
#include <cstdint>
#include <string>

namespace gravity { namespace http {
constexpr uint32_t ConnectMs = 3000;
constexpr uint32_t DnsMs = 4000;
constexpr uint32_t HandshakeMs = 5000;
constexpr uint32_t IdleMs = 3000;
constexpr uint32_t TotalMs = 14000;
constexpr uint32_t ObservationMs = 10000;
constexpr size_t HealthBytes = 1024;
constexpr size_t PairedBytes = 8192;
constexpr size_t LegacyBytes = 16384;

enum class Failure {
    None, Config, Clock, Dns, Connect, Tls, Timeout, Truncated, Headers, ContentType,
    Framing, TooLarge, Redirect, Json, Memory
};
const char* failureName(Failure failure);

struct Endpoint {
    std::string host;
    std::string authority;
    uint16_t port = 0;
    bool tls = true;
};
bool parseEndpoint(std::string url, bool allowLabHttp, Endpoint& endpoint);
bool validDeviceToken(const std::string& token);

struct Response {
    int status = 0;
    Failure failure = Failure::None;
    size_t size = 0;
};
class Input {
public:
    virtual ~Input() = default;
    // Byte 0..255, -1 for EOF and -2 for a read deadline.
    virtual int byte() = 0;
};
Response readResponse(Input& input, char* body, size_t capacity);
} }

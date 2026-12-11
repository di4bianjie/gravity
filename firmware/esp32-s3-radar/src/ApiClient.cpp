#include "ApiClient.h"
#include "TlsDates.h"
#include "WiFiManager.h"
#include <algorithm>
#include <atomic>
#include <cerrno>
#include <cstring>
#include <memory>
#include <esp_heap_caps.h>
#include <esp_system.h>
#include <fcntl.h>
#include <lwip/dns.h>
#include <lwip/sockets.h>
#include <lwip/tcpip.h>
#include <mbedtls/ssl.h>
#include <mbedtls/net_sockets.h>

namespace {
using namespace gravity::http;

struct Deadline {
    uint32_t start = millis();
    uint32_t budget;
    explicit Deadline(uint32_t ms) : budget(ms) {}
    uint32_t remaining() const { return budget - std::min(budget, uint32_t(millis() - start)); }
};

// One DNS query can outlive its caller's budget. Its storage remains owned by the
// resolver until the lwIP callback has returned, even across disconnect/retry.
enum DnsState { Idle, Pending, Done, Abandoned };
std::atomic<int> dnsState{Idle};
char dnsHost[254];
uint32_t dnsAddress;

void dnsFinished(const char*, const ip_addr_t* address, void*) {
    dnsAddress = address && IP_IS_V4(address) ? ip4_addr_get_u32(ip_2_ip4(address)) : 0;
    int expected = Pending;
    if (!dnsState.compare_exchange_strong(expected, Done)) dnsState.store(Idle);
}

void dnsStart(void*) {
    ip_addr_t address{};
    const auto status = dns_gethostbyname_addrtype(dnsHost, &address, dnsFinished, nullptr, LWIP_DNS_ADDRTYPE_IPV4);
    if (status != ERR_INPROGRESS) dnsFinished(nullptr, status == ERR_OK ? &address : nullptr, nullptr);
}

uint32_t resolve(const Endpoint& endpoint, const Deadline& total) {
    in_addr address{};
    if (inet_pton(AF_INET, endpoint.host.c_str(), &address) == 1) return address.s_addr;
    int expected = Idle;
    if (!dnsState.compare_exchange_strong(expected, Pending)) return 0;
    memcpy(dnsHost, endpoint.host.c_str(), endpoint.host.size() + 1);
    if (tcpip_try_callback(dnsStart, nullptr) != ERR_OK) {
        dnsState.store(Idle);
        return 0;
    }
    Deadline stage(std::min(DnsMs, total.remaining()));
    while (dnsState.load() == Pending && stage.remaining() && total.remaining()) delay(2);
    expected = Pending;
    if (dnsState.compare_exchange_strong(expected, Abandoned)) return 0;
    const uint32_t result = dnsAddress;
    dnsState.store(Idle);
    return stage.remaining() && total.remaining() ? result : 0;
}

bool privateIPv4(uint32_t address) {
    const auto ip = ntohl(address);
    return (ip >> 24) == 10 || (ip >> 20) == 0xac1 || (ip >> 16) == 0xc0a8;
}

int randomBytes(void*, unsigned char* output, size_t size) {
    esp_fill_random(output, size);
    return 0;
}

#ifdef GRAVITY_NET_DIAGNOSTICS
void resourcePoint(const char* phase) {
    constexpr auto caps = MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT;
    Serial.printf("TLS_RESOURCE phase=%s internal_free=%u internal_low=%u internal_largest=%u\n", phase,
        unsigned(heap_caps_get_free_size(caps)), unsigned(heap_caps_get_minimum_free_size(caps)),
        unsigned(heap_caps_get_largest_free_block(caps)));
}
#endif

class Channel : public Input {
public:
    explicit Channel(uint32_t budget) : total_(budget) {
        mbedtls_ssl_init(&ssl_);
        mbedtls_ssl_config_init(&config_);
        mbedtls_x509_crt_init(&ca_);
    }
    ~Channel() override {
        mbedtls_ssl_free(&ssl_);
        mbedtls_ssl_config_free(&config_);
        mbedtls_x509_crt_free(&ca_);
        if (fd_ >= 0) lwip_close(fd_);
    }

    Failure open(const Endpoint& endpoint, const ConfigStore& settings) {
        tls_ = endpoint.tls;
        const char* ca = settings.caPem;
        if (tls_ && !clock_()) return Failure::Clock;
        if (tls_ && !ca[0]) return Failure::Config;
        uint32_t ip = 0;
#ifdef GRAVITY_PHASE3_LAB
        if (settings.labAddress[0]) {
            in_addr address{};
            if (!tls_ || endpoint.host != "gravity.test" || inet_pton(AF_INET, settings.labAddress, &address) != 1 ||
                !privateIPv4(address.s_addr)) return Failure::Config;
            ip = address.s_addr;
        }
#endif
        if (!ip) ip = resolve(endpoint, total_);
        if (!ip || !total_.remaining()) return Failure::Dns;
        if (!tls_ && !privateIPv4(ip)) return Failure::Config;
        fd_ = lwip_socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
        if (fd_ < 0 || lwip_fcntl(fd_, F_SETFL, O_NONBLOCK) < 0) return Failure::Connect;
        sockaddr_in address{};
        address.sin_family = AF_INET;
        address.sin_port = htons(endpoint.port);
        address.sin_addr.s_addr = ip;
        Deadline tcp(ConnectMs);
        if (lwip_connect(fd_, reinterpret_cast<sockaddr*>(&address), sizeof(address)) < 0) {
            if (errno != EINPROGRESS && errno != EWOULDBLOCK) return Failure::Connect;
            if (!wait(true, tcp)) return Failure::Timeout;
            int error = 0;
            socklen_t length = sizeof(error);
            if (lwip_getsockopt(fd_, SOL_SOCKET, SO_ERROR, &error, &length) != 0 || error) return Failure::Connect;
        }
        if (!tls_) return Failure::None;

#ifdef GRAVITY_NET_DIAGNOSTICS
        resourcePoint("before_tls_setup");
#endif

        const unsigned char* pem = reinterpret_cast<const unsigned char*>(ca);
        if (mbedtls_x509_crt_parse(&ca_, pem, strlen(ca)+1) != 0 ||
            mbedtls_ssl_config_defaults(&config_, MBEDTLS_SSL_IS_CLIENT, MBEDTLS_SSL_TRANSPORT_STREAM,
                                         MBEDTLS_SSL_PRESET_DEFAULT) != 0) return Failure::Tls;
        mbedtls_ssl_conf_min_version(&config_, MBEDTLS_SSL_MAJOR_VERSION_3, MBEDTLS_SSL_MINOR_VERSION_3);
        mbedtls_ssl_conf_authmode(&config_, MBEDTLS_SSL_VERIFY_REQUIRED);
        mbedtls_ssl_conf_ca_chain(&config_, &ca_, nullptr);
        mbedtls_ssl_conf_rng(&config_, randomBytes, nullptr);
        mbedtls_ssl_conf_verify(&config_, gravity::verifyCertificateDates, &clock_);
        if (mbedtls_ssl_setup(&ssl_, &config_) != 0 ||
            mbedtls_ssl_set_hostname(&ssl_, endpoint.host.c_str()) != 0) return Failure::Tls;
        mbedtls_ssl_set_bio(&ssl_, this, &networkSend, &networkReceive, nullptr);
        Deadline handshake(HandshakeMs);
        int rc;
#ifdef GRAVITY_NET_DIAGNOSTICS
        bool sampledHandshake = false;
#endif
        do {
            if (!handshake.remaining() || !total_.remaining()) return Failure::Timeout;
            rc = mbedtls_ssl_handshake(&ssl_);
#ifdef GRAVITY_NET_DIAGNOSTICS
            if (!sampledHandshake && want(rc)) {
                resourcePoint("during_tls_handshake");
                sampledHandshake = true;
            }
#endif
            if (want(rc) && !wait(rc == MBEDTLS_ERR_SSL_WANT_WRITE, handshake)) return Failure::Timeout;
        } while (want(rc));
#ifdef GRAVITY_NET_DIAGNOSTICS
        resourcePoint("after_tls_handshake");
        Serial.printf("TLS_RESULT rc=%d flags=0x%08lx ms=%lu\n", rc,
                      static_cast<unsigned long>(mbedtls_ssl_get_verify_result(&ssl_)), static_cast<unsigned long>(millis()));
#endif
        if (!handshake.remaining() || !total_.remaining()) return Failure::Timeout;
        return rc == 0 && mbedtls_ssl_get_verify_result(&ssl_) == 0 && clock_() ? Failure::None : Failure::Tls;
    }

    bool write(const std::string& data) {
        size_t offset = 0;
        Deadline idle(IdleMs);
        while (offset < data.size() && idle.remaining() && total_.remaining()) {
            const auto size = std::min(size_t(4096), data.size()-offset);
            const auto* bytes = reinterpret_cast<const unsigned char*>(data.data()+offset);
            const int sent = tls_ ? mbedtls_ssl_write(&ssl_, bytes, size) : networkSend(this, bytes, size);
            if (sent > 0) {
                offset += size_t(sent);
                idle.start = millis();
            } else if (!want(sent) || !wait(sent == MBEDTLS_ERR_SSL_WANT_WRITE, idle)) return false;
        }
        return offset == data.size() && total_.remaining() != 0;
    }

    int byte() override {
        if (!total_.remaining()) return -2;
        if (offset_ < length_) return buffer_[offset_++];
        Deadline idle(IdleMs);
        for (;;) {
            if (!idle.remaining() || !total_.remaining()) return -2;
            const int n = tls_ ? mbedtls_ssl_read(&ssl_, buffer_, sizeof(buffer_)) :
                                 networkReceive(this, buffer_, sizeof(buffer_));
            if (n > 0) {
                offset_ = 1;
                length_ = size_t(n);
                return buffer_[0];
            }
            if (!want(n)) return -1;
            if (!wait(n == MBEDTLS_ERR_SSL_WANT_WRITE, idle)) return -2;
        }
    }

private:
    bool wait(bool writing, const Deadline& stage) {
        const uint32_t remaining = std::min(total_.remaining(), stage.remaining());
        if (!remaining || fd_ >= FD_SETSIZE) return false;
        fd_set ready;
        FD_ZERO(&ready);
        FD_SET(fd_, &ready);
        timeval timeout{long(remaining/1000), long((remaining%1000)*1000)};
        return lwip_select(fd_+1, writing ? nullptr : &ready, writing ? &ready : nullptr, nullptr, &timeout) > 0;
    }

    static bool want(int rc) { return rc == MBEDTLS_ERR_SSL_WANT_READ || rc == MBEDTLS_ERR_SSL_WANT_WRITE; }
    static int networkSend(void* context, const unsigned char* data, size_t size) {
        const auto& self = *static_cast<Channel*>(context);
        if (!self.total_.remaining()) return MBEDTLS_ERR_SSL_TIMEOUT;
        const int n = lwip_send(self.fd_, data, size, 0);
        if (n >= 0) return n;
        return errno == EAGAIN || errno == EWOULDBLOCK || errno == EINTR ?
            MBEDTLS_ERR_SSL_WANT_WRITE : MBEDTLS_ERR_NET_SEND_FAILED;
    }
    static int networkReceive(void* context, unsigned char* data, size_t size) {
        const auto& self = *static_cast<Channel*>(context);
        if (!self.total_.remaining()) return MBEDTLS_ERR_SSL_TIMEOUT;
        const int n = lwip_recv(self.fd_, data, size, 0);
        if (n >= 0) return n;
        return errno == EAGAIN || errno == EWOULDBLOCK || errno == EINTR ?
            MBEDTLS_ERR_SSL_WANT_READ : MBEDTLS_ERR_NET_RECV_FAILED;
    }

    Deadline total_;
    gravity::VerifiedTime clock_ = WiFiManager::verifiedTime;
    int fd_ = -1;
    bool tls_ = true;
    mbedtls_ssl_context ssl_{};
    mbedtls_ssl_config config_{};
    mbedtls_x509_crt ca_{};
    unsigned char buffer_[768];
    size_t offset_ = 0, length_ = 0;
};

using Body = std::unique_ptr<char, decltype(&heap_caps_free)>;
Body responseBuffer(size_t size) {
    auto* memory = heap_caps_malloc(size, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
    if (!memory) memory = heap_caps_malloc(size, MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
    return Body(static_cast<char*>(memory), heap_caps_free);
}

Response exchange(const ConfigStore& config, const std::string* payload, char* body, size_t cap, uint32_t budget) {
    Response response;
    const std::string token = payload ? config.deviceToken.c_str() : "";
    Endpoint endpoint;
    if (!parseEndpoint(config.backendUrl.c_str(), ConfigStore::labHttpAllowed(), endpoint) ||
        (payload && (!validDeviceToken(token) || payload->size() > 8192))) {
        response.failure = Failure::Config;
        return response;
    }
    Channel channel(budget);
    response.failure = channel.open(endpoint, config);
    if (response.failure != Failure::None) return response;
    std::string request = payload ? "POST /api/v1/device/events" : "GET /api/v1/health";
    request += " HTTP/1.1\r\nHost: " + endpoint.authority + "\r\nAccept: application/json\r\nConnection: close\r\n";
    if (payload) {
        request += "Content-Type: application/json\r\nX-Device-Token: " + token +
                   "\r\nContent-Length: " + std::to_string(payload->size()) + "\r\n";
    }
    request += "\r\n";
    if (!channel.write(request) || (payload && !channel.write(*payload))) {
        response.failure = Failure::Timeout;
        return response;
    }
    return readResponse(channel, body, cap);
}
}

gravity::EventResult ApiClient::postEvents(const std::string& payload, gravity::UploadKind kind,
                                          uint32_t generation, uint32_t capturedAt) {
    gravity::EventResult result;
    const uint32_t age = millis() - capturedAt;
    const bool observation = kind == gravity::UploadKind::Observation ||
                             (kind == gravity::UploadKind::Legacy && payload != "{\"events\":[]}");
    if (observation && age >= ObservationMs) {
        result.wire.failure = Failure::Timeout;
        return result;
    }
    const size_t cap = kind == gravity::UploadKind::Legacy ? LegacyBytes : PairedBytes;
    auto body = responseBuffer(cap);
    if (!body) {
        result.wire.failure = Failure::Memory;
        return result;
    }
    const auto wire = exchange(config_, &payload, body.get(), cap,
                               observation ? ObservationMs - age : TotalMs);
    return gravity::readEventReply(wire, body.get(), kind, generation);
}

HealthResult ApiClient::health() {
    HealthResult result;
    auto body = responseBuffer(HealthBytes);
    if (!body) {
        result.failure = Failure::Memory;
        return result;
    }
    const auto wire = exchange(config_, nullptr, body.get(), HealthBytes, TotalMs);
    result.httpStatus = wire.status;
    result.failure = wire.failure;
    if (wire.failure != Failure::None || wire.status != 200) return result;
    StaticJsonDocument<512> doc;
    if (deserializeJson(doc, body.get(), wire.size) || doc["status"] != "ok" ||
        (doc["service"] != "gravity-account-api" && doc["service"] != "gravity-device-api")) {
        result.failure = Failure::Json;
    } else result.healthy = true;
    return result;
}

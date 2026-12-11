#include "HostHttp.h"
#include <algorithm>
#include <cctype>

namespace gravity { namespace http {
namespace {
constexpr size_t LineBytes = 512;
constexpr size_t HeaderBytes = 4096;

bool alphaNum(char c) {
    return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9');
}

bool digits(const std::string& s, size_t limit, size_t& value, unsigned base = 10) {
    value = 0;
    if (s.empty()) return false;
    for (char c : s) {
        unsigned digit = c >= '0' && c <= '9' ? unsigned(c - '0') :
                         c >= 'a' && c <= 'f' ? unsigned(c - 'a' + 10) :
                         c >= 'A' && c <= 'F' ? unsigned(c - 'A' + 10) : 16;
        if (digit >= base || digit > limit || value > (limit - digit) / base) return false;
        value = value * base + digit;
    }
    return true;
}

std::string lower(std::string s) {
    for (char& c : s) c = char(std::tolower(static_cast<unsigned char>(c)));
    return s;
}

std::string trim(const std::string& s) {
    const auto first = s.find_first_not_of(" \t");
    return first == std::string::npos ? std::string{} : s.substr(first, s.find_last_not_of(" \t") - first + 1);
}

class Reader {
public:
    Reader(Input& input, size_t cap) : input_(input), budget_(HeaderBytes * 2 + cap * 8) {}
    bool next(int& value) {
        if (!budget_) return fail(Failure::TooLarge);
        --budget_;
        value = input_.byte();
        return value >= 0 || fail(value == -2 ? Failure::Timeout : Failure::Truncated);
    }
    bool crlf() {
        int a, b;
        return next(a) && next(b) && ((a == '\r' && b == '\n') || fail(Failure::Framing));
    }
    bool line(std::string& text) {
        text.clear();
        int c;
        while (next(c)) {
            if (c == '\r') return next(c) && (c == '\n' || fail(Failure::Framing));
            if ((c < 32 && c != '\t') || c > 126) return fail(Failure::Framing);
            if (text.size() == LineBytes) return fail(Failure::TooLarge);
            text.push_back(char(c));
        }
        return false;
    }
    bool fail(Failure reason) { error = reason; return false; }
    Failure error = Failure::None;
private:
    Input& input_;
    size_t budget_;
};
}

const char* failureName(Failure failure) {
    switch (failure) {
        case Failure::None: return "none";
        case Failure::Config: return "configuration";
        case Failure::Clock: return "clock_not_synced";
        case Failure::Dns: return "dns";
        case Failure::Connect: return "tcp_connect";
        case Failure::Tls: return "tls_verify_or_handshake";
        case Failure::Timeout: return "deadline";
        case Failure::Truncated: return "truncated";
        case Failure::Headers: return "headers";
        case Failure::ContentType: return "non_json_gateway_response";
        case Failure::Framing: return "framing";
        case Failure::TooLarge: return "response_too_large";
        case Failure::Redirect: return "redirect_blocked";
        case Failure::Json: return "invalid_json_contract";
        case Failure::Memory: return "insufficient_memory";
    }
    return "unknown";
}

bool parseEndpoint(std::string url, bool allowLabHttp, Endpoint& endpoint) {
    Endpoint parsed;
    if (url.compare(0, 8, "https://") == 0) url.erase(0, 8);
    else if (allowLabHttp && url.compare(0, 7, "http://") == 0) {
        url.erase(0, 7);
        parsed.tls = false;
    } else return false;
    if (!url.empty() && url.back() == '/') url.pop_back();
    if (url.empty() || url.size() > 259) return false;
    parsed.authority = url;
    const auto colon = url.find(':');
    parsed.host = url.substr(0, colon);
    if (parsed.host.empty() || parsed.host.size() > 253) return false;
    size_t position = 0;
    while (position < parsed.host.size()) {
        const auto dot = parsed.host.find('.', position);
        const size_t end = dot == std::string::npos ? parsed.host.size() : dot;
        if (end == position || end - position > 63 || !alphaNum(parsed.host[position]) || !alphaNum(parsed.host[end-1])) return false;
        for (size_t i = position; i < end; ++i)
            if (!alphaNum(parsed.host[i]) && parsed.host[i] != '-') return false;
        if (end == parsed.host.size()) break;
        position = end + 1;
        if (position == parsed.host.size()) return false;
    }
    // This SDK verifies DNS SANs. Use a real DNS name for HTTPS, including in the lab.
    if (parsed.tls && parsed.host.find_first_not_of("0123456789.") == std::string::npos) return false;
    size_t port = parsed.tls ? 443 : 80;
    if (colon != std::string::npos && (!digits(url.substr(colon + 1), 65535, port) || !port)) return false;
    parsed.port = uint16_t(port);
    endpoint = std::move(parsed);
    return true;
}

bool validDeviceToken(const std::string& token) {
    return !token.empty() && token.size() <= 128 && std::all_of(token.begin(), token.end(), [](char c) {
        return alphaNum(c) || c == '_' || c == '-';
    });
}

Response readResponse(Input& input, char* body, size_t capacity) {
    Reader reader(input, capacity);
    Response response;
    auto fail = [&](Failure error) { response.failure = error; return response; };
    std::string line;
    line.reserve(LineBytes);
    if (!reader.line(line)) return fail(reader.error);
    size_t status;
    if ((line.compare(0, 9, "HTTP/1.1 ") && line.compare(0, 9, "HTTP/1.0 ")) || line.size() < 12 ||
        (line.size() > 12 && line[12] != ' ') || !digits(line.substr(9, 3), 599, status) || status < 200)
        return fail(Failure::Headers);
    response.status = int(status);
    if (status >= 300 && status < 400) return fail(Failure::Redirect);

    size_t head = line.size() + 2;
    size_t length = 0;
    bool haveLength = false, chunked = false, haveType = false, json = false, encoded = false;
    for (;;) {
        if (!reader.line(line)) return fail(reader.error);
        head += line.size() + 2;
        if (head > HeaderBytes) return fail(Failure::TooLarge);
        if (line.empty()) break;
        const auto colon = line.find(':');
        if (colon == std::string::npos || colon == 0 || line[0] == ' ' || line[0] == '\t') return fail(Failure::Headers);
        const auto name = lower(line.substr(0, colon));
        const auto value = lower(trim(line.substr(colon + 1)));
        if (name == "content-length") {
            if (haveLength || !digits(value, SIZE_MAX, length)) return fail(Failure::Framing);
            haveLength = true;
        } else if (name == "transfer-encoding") {
            if (chunked || value != "chunked") return fail(Failure::Framing);
            chunked = true;
        } else if (name == "content-type") {
            if (haveType) return fail(Failure::Headers);
            haveType = true;
            json = trim(value.substr(0, value.find(';'))) == "application/json";
        } else if (name == "content-encoding") {
            encoded = encoded || value != "identity";
        }
    }
    if (!json) return fail(Failure::ContentType);
    if (encoded || haveLength == chunked) return fail(Failure::Framing);
    for (;;) {
        if (chunked) {
            if (!reader.line(line)) return fail(reader.error);
            if (!digits(line.substr(0, line.find(';')), SIZE_MAX, length, 16)) return fail(Failure::Framing);
            if (!length) {
                size_t trailers = 0;
                do {
                    if (!reader.line(line)) return fail(reader.error);
                    trailers += line.size() + 2;
                    if (trailers > HeaderBytes) return fail(Failure::TooLarge);
                    if (!line.empty() && line.find(':') == std::string::npos) return fail(Failure::Framing);
                } while (!line.empty());
                return response;
            }
        }
        if (length > capacity - response.size) return fail(Failure::TooLarge);
        for (size_t i = 0; i < length; ++i) {
            int byte;
            if (!reader.next(byte)) return fail(reader.error);
            body[response.size++] = char(byte);
        }
        if (!chunked) return response;
        if (!reader.crlf()) return fail(reader.error);
    }
}
} }

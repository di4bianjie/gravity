#include "ApiClient.h"
#include <HTTPClient.h>
#include <WiFiClient.h>
#include <ArduinoJson.h>
#include <WiFi.h>

// Stream parsing retains only the response fields needed by the hardware.
// Read budget also bounds ignored nodes and guards against slow/oversized bodies.
class ResponseReader {
public:
    ResponseReader(Stream& input) : input_(input), started_(millis()) {}
    int read() {
        if (count_ >= 262144 || uint32_t(millis()-started_) >= 5000) return -1;
        ++count_;
        uint8_t byte;
        return input_.readBytes(&byte,1)==1 ? byte : -1;
    }
    size_t readBytes(char* buffer, size_t length) {
        size_t n=0; int c;
        while(n<length && (c=read())>=0) buffer[n++]=char(c);
        return n;
    }
private:
    Stream& input_;
    uint32_t started_;
    size_t count_=0;
};

EventResult ApiClient::postEvents(const std::string& payload, const String& deviceToken) {
    EventResult result;
    if(deviceToken.isEmpty() || deviceToken.indexOf('\r')>=0 || deviceToken.indexOf('\n')>=0) {
        result.httpStatus=401; result.reply.errorCode="DEVICE_UNAUTHORIZED"; return result;
    }
    WiFiClient transport;
    HTTPClient http;
    http.setConnectTimeout(3000);
    http.setTimeout(3000);
    http.setFollowRedirects(HTTPC_DISABLE_FOLLOW_REDIRECTS);
    http.useHTTP10(true); // Local FastAPI: identity framing, no chunk wrapper in JSON stream.
    if(!http.begin(transport,baseUrl_+"/api/v1/device/events")) return result;
    http.addHeader("X-Device-Token",deviceToken);
    http.addHeader("Content-Type","application/json");
    result.httpStatus=http.POST(reinterpret_cast<uint8_t*>(const_cast<char*>(payload.data())),payload.size());
    if(result.httpStatus>0) {
        transport.setTimeout(3000);
        ResponseReader reader(http.getStream());
        result.reply=gravity::parseReply(reader,result.httpStatus);
    }
    http.end();
    return result;
}

HealthResult ApiClient::health(bool verbose) {
    WiFiClient transport;
    HTTPClient http;
    HealthResult result;
    const char* failure = nullptr;
    if (verbose) Serial.println("\n========== BACKEND HEALTH CHECK ==========");
    if (WiFi.status() != WL_CONNECTED) {
        if (verbose) Serial.println("[HEALTH] Wi-Fi not connected\n========== TEST FAILED ==========");
        return result;
    }
    if (verbose) {
        Serial.println("[WiFi] Connected");
        Serial.println("[WiFi] Local IP: " + WiFi.localIP().toString());
        Serial.println("[HTTP] GET /api/v1/health");
    }
    http.setConnectTimeout(3000);
    http.setTimeout(3000);
    http.setFollowRedirects(HTTPC_DISABLE_FOLLOW_REDIRECTS);
    if (!http.begin(transport, baseUrl_ + "/api/v1/health")) {
        http.end();
        transport.stop();
        if (verbose) Serial.println("[HEALTH] HTTP initialization failed\n========== TEST FAILED ==========");
        return result;
    }
    result.httpStatus = http.GET();
    if (verbose) Serial.printf("[HTTP] Status Code: %d\n", result.httpStatus);
    // The health contract is small. Reject absent/oversized Content-Length;
    // avoid allocating an unbounded body or accepting a proxy HTML error page.
    const int length = http.getSize();
    if (result.httpStatus <= 0) {
        failure = "HTTP connection/read failed (possible timeout)";
        if (verbose) Serial.println("[HTTP] Error: " + HTTPClient::errorToString(result.httpStatus));
    } else if (result.httpStatus != 200) {
        failure = "Unexpected HTTP status (expected 200)";
    } else if (length <= 0 || length > 1024) {
        failure = "Missing or invalid Content-Length (expected 1..1024)";
    } else {
        const String body = http.getString();
        if (int(body.length()) != length) {
            failure = "Incomplete HTTP body (possible read timeout)";
        } else {
            StaticJsonDocument<1536> json;
            const auto error = deserializeJson(json, body);
            if (error) {
                failure = "JSON parsing failed";
                if (verbose) Serial.println(String("[HTTP] JSON error: ") + error.c_str());
            } else if (!json["status"].is<const char*>() || String(json["status"].as<const char*>()) != "ok") {
                failure = "JSON status is not ok";
            } else if (!json["service"].is<const char*>() || String(json["service"].as<const char*>()) != "gravity-device-api") {
                failure = "JSON service mismatch";
            } else {
                result.healthy = true;
                if (verbose) {
                    // Only the public health fields are logged; no arbitrary server text.
                    StaticJsonDocument<256> publicFields;
                    publicFields["status"] = json["status"];
                    publicFields["service"] = json["service"];
                    publicFields["version"] = json["version"];
                    Serial.println("[HTTP] Response (public health fields):");
                    serializeJsonPretty(publicFields, Serial);
                    Serial.println();
                }
            }
        }
    }
    http.end();
    transport.stop();
    if (verbose) {
        if (result.healthy) Serial.println("[HEALTH] Backend reachable\n[HEALTH] JSON validation passed\n========== TEST PASSED ==========");
        else {
            Serial.printf("[HEALTH] %s\n", failure ? failure : "Unknown failure");
            Serial.println("========== TEST FAILED ==========");
        }
    }
    return result;
}


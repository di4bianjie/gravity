#include "TlsDates.h"
#include <mbedtls/ssl.h>
#include <mbedtls/net_sockets.h>
#include <mbedtls/entropy.h>
#include <mbedtls/ctr_drbg.h>
#include <mbedtls/version.h>
#include <cstdio>
#include <string>

#ifdef MBEDTLS_HAVE_TIME_DATE
#error Build the native harness with the stock ESP date-check policy disabled.
#endif

namespace {
std::time_t currentTime() { return std::time(nullptr); }
std::time_t unsynchronized() { return 0; }

struct Client {
    mbedtls_ssl_context ssl;
    mbedtls_ssl_config config;
    mbedtls_net_context net;
    mbedtls_x509_crt ca;
    mbedtls_entropy_context entropy;
    mbedtls_ctr_drbg_context rng;

    Client() {
        mbedtls_ssl_init(&ssl);
        mbedtls_ssl_config_init(&config);
        mbedtls_net_init(&net);
        mbedtls_x509_crt_init(&ca);
        mbedtls_entropy_init(&entropy);
        mbedtls_ctr_drbg_init(&rng);
    }
    ~Client() {
        mbedtls_ssl_free(&ssl);
        mbedtls_ssl_config_free(&config);
        mbedtls_net_free(&net);
        mbedtls_x509_crt_free(&ca);
        mbedtls_ctr_drbg_free(&rng);
        mbedtls_entropy_free(&entropy);
    }
};
}

int main(int argc, char** argv) {
    if (argc != 4) return 2;
    const std::string policy = argv[3];
    gravity::VerifiedTime clock = policy == "unsynced" ? unsynchronized : currentTime;
    Client client;
    if (mbedtls_x509_crt_parse_file(&client.ca, argv[1]) != 0 ||
        mbedtls_ctr_drbg_seed(&client.rng, mbedtls_entropy_func, &client.entropy, nullptr, 0) != 0 ||
        mbedtls_ssl_config_defaults(&client.config, MBEDTLS_SSL_IS_CLIENT, MBEDTLS_SSL_TRANSPORT_STREAM,
                                     MBEDTLS_SSL_PRESET_DEFAULT) != 0) return 3;
    mbedtls_ssl_conf_min_version(&client.config, MBEDTLS_SSL_MAJOR_VERSION_3, MBEDTLS_SSL_MINOR_VERSION_3);
    mbedtls_ssl_conf_rng(&client.config, mbedtls_ctr_drbg_random, &client.rng);
    mbedtls_ssl_conf_ca_chain(&client.config, &client.ca, nullptr);
    mbedtls_ssl_conf_authmode(&client.config, MBEDTLS_SSL_VERIFY_REQUIRED);
    if (policy != "stock") mbedtls_ssl_conf_verify(&client.config, gravity::verifyCertificateDates, &clock);
    if (mbedtls_ssl_setup(&client.ssl, &client.config) != 0 ||
        mbedtls_ssl_set_hostname(&client.ssl, "gravity.test") != 0 ||
        mbedtls_net_connect(&client.net, "127.0.0.1", argv[2], MBEDTLS_NET_PROTO_TCP) != 0) return 4;
    mbedtls_ssl_set_bio(&client.ssl, &client.net, mbedtls_net_send, mbedtls_net_recv, mbedtls_net_recv_timeout);
    const int rc = mbedtls_ssl_handshake(&client.ssl);
    const auto flags = mbedtls_ssl_get_verify_result(&client.ssl);
    const bool expectedSuccess = policy == "ok" || policy == "stock";
    const uint32_t expectedFlag = policy == "expired" ? MBEDTLS_X509_BADCERT_EXPIRED :
                                  policy == "future" ? MBEDTLS_X509_BADCERT_FUTURE :
                                  policy == "name" ? MBEDTLS_X509_BADCERT_CN_MISMATCH :
                                  policy == "ca" ? MBEDTLS_X509_BADCERT_NOT_TRUSTED : MBEDTLS_X509_BADCERT_OTHER;
    printf("NATIVE mbedTLS %s policy=%s handshake=%d verify_flags=0x%08lx\n",
           MBEDTLS_VERSION_STRING, argv[3], rc, static_cast<unsigned long>(flags));
    const bool passed = expectedSuccess ? rc == 0 && flags == 0 :
                        rc == MBEDTLS_ERR_X509_CERT_VERIFY_FAILED && (flags & expectedFlag);
    return passed ? 0 : 1;
}

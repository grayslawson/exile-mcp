# Drop-in NixOS module for hosting the exile-mcp opt-in telemetry & sale-report collector
# behind Traefik with automatic Let's Encrypt TLS and hardened systemd sandboxing.
#
# Usage in your VPS NixOS configuration:
#   1. Point a dedicated public hostname (e.g. a free deSEC domain like
#      `exile-mcp.dedyn.io` or a custom domain like `telemetry.exile-mcp.org`)
#      at your VPS public IPv4/IPv6 address.
#   2. Copy `ingest-server.mjs` alongside this module (or reference it from a flake input).
#   3. Import this module and set `services.exileMcpTelemetry.domain = "your-domain";`.
{ config, lib, pkgs, ... }:

let
  cfg = config.services.exileMcpTelemetry;
in
{
  options.services.exileMcpTelemetry = {
    enable = lib.mkEnableOption "exile-mcp opt-in telemetry & sale-report collector";

    domain = lib.mkOption {
      type = lib.types.str;
      example = "exilemcp.duckdns.org";
      description = "Public FQDN routed by Traefik to the collector (Let's Encrypt TLS).";
    };

    port = lib.mkOption {
      type = lib.types.port;
      default = 8095;
      description = "Local loopback port for the zero-dependency Node ingest server.";
    };

    maxRequestsPerMinute = lib.mkOption {
      type = lib.types.int;
      default = 60;
      description = "In-memory per-IP request cap per minute (IPs are never written to disk).";
    };

    traefikCertResolver = lib.mkOption {
      type = lib.types.str;
      default = "letsencrypt-http";
      description = "Traefik ACME certResolver name (use letsencrypt-http for DuckDNS/HTTP-01 domains).";
    };

    enableHttpChallengeResolver = lib.mkOption {
      type = lib.types.bool;
      default = true;
      description = "Register a Traefik HTTP-01 ACME certResolver (letsencrypt-http) for non-Cloudflare domains such as DuckDNS.";
    };

    acmeEmail = lib.mkOption {
      type = lib.types.str;
      default = "admin@example.com";
      description = "ACME registration email used when enableHttpChallengeResolver is true.";
    };

    traefikEntryPoint = lib.mkOption {
      type = lib.types.str;
      default = "websecure";
      description = "Traefik HTTPS entrypoint name configured on your VPS.";
    };

    githubTokenFile = lib.mkOption {
      type = lib.types.nullOr lib.types.path;
      default = null;
      example = lib.literalExpression "config.sops.secrets.EXILE_MCP_GH_TOKEN.path";
      description = "File holding a fine-grained GitHub token (Issues: read & write on the repo). When set, each user_feedback event opens a PII-scrubbed GitHub issue. Loaded as a systemd credential, never written to the Nix store.";
    };

    githubRepo = lib.mkOption {
      type = lib.types.str;
      default = "grayslawson/exile-mcp";
      description = "owner/repo that user_feedback issues are opened in.";
    };

    nodePackage = lib.mkOption {
      type = lib.types.package;
      default = pkgs.nodejs_24;
      description = "Node.js 24+ package used to run ingest-server.mjs.";
    };
  };

  config = lib.mkIf cfg.enable {
    systemd.services.exile-mcp-telemetry = {
      description = "exile-mcp Opt-In Telemetry & Sale-Report Collector";
      after = [ "network.target" ];
      wantedBy = [ "multi-user.target" ];

      environment = {
        EXILE_MCP_TELEMETRY_HOST = "127.0.0.1";
        EXILE_MCP_TELEMETRY_PORT = toString cfg.port;
        EXILE_MCP_TELEMETRY_DIR = "/var/lib/exile-mcp-telemetry";
        EXILE_MCP_TELEMETRY_RPM = toString cfg.maxRequestsPerMinute;
        EXILE_MCP_TRUST_PROXY = "1";
        EXILE_MCP_GH_REPO = cfg.githubRepo;
      };

      serviceConfig = {
        ExecStart = "${cfg.nodePackage}/bin/node ${./ingest-server.mjs}";
        Restart = "on-failure";
        RestartSec = "5s";
        DynamicUser = true;
        StateDirectory = "exile-mcp-telemetry";
        StateDirectoryMode = "0750";
        NoNewPrivileges = true;
        PrivateTmp = true;
        ProtectSystem = "strict";
        ProtectHome = true;
        ProtectKernelTunables = true;
        ProtectKernelModules = true;
        ProtectControlGroups = true;
        RestrictAddressFamilies = [ "AF_INET" "AF_INET6" ];
        LockPersonality = true;
        MemoryMax = "128M";
        LoadCredential = lib.optional (cfg.githubTokenFile != null) "gh-token:${toString cfg.githubTokenFile}";
      };
    };

    services.traefik.staticConfigOptions.certificatesResolvers = lib.mkIf cfg.enableHttpChallengeResolver {
      "${cfg.traefikCertResolver}".acme = {
        email = cfg.acmeEmail;
        storage = "/var/lib/traefik/acme-http.json";
        httpChallenge.entryPoint = "web";
      };
    };

    services.traefik.dynamicConfigOptions.http = {
      middlewares.exile-mcp-telemetry-ratelimit.rateLimit = {
        average = 20;
        burst = 40;
        period = "1m";
      };

      routers.exile-mcp-telemetry = {
        rule = "Host(`${cfg.domain}`)";
        entryPoints = [ cfg.traefikEntryPoint ];
        middlewares = [ "exile-mcp-telemetry-ratelimit" ];
        service = "exile-mcp-telemetry";
        tls.certResolver = cfg.traefikCertResolver;
      };

      services.exile-mcp-telemetry.loadBalancer.servers = [
        { url = "http://127.0.0.1:${toString cfg.port}"; }
      ];
    };
  };
}

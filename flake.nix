{
  description = "ExileMcp — Standalone Path of Exile 2 (1.0) Intelligence MCP Server & CLI";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  };

  outputs = { self, nixpkgs }:
    let
      systems = [ "x86_64-linux" "aarch64-linux" "x86_64-darwin" "aarch64-darwin" ];
      forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
    in
    {
      packages = forAllSystems (pkgs:
        let
          node = (pkgs.nodejs_26 or pkgs.nodejs_24);
        in
        {
          default = pkgs.stdenv.mkDerivation {
            pname = "exile-mcp";
            version = "1.1.0-nightly.20261225.2"; # x-release-please-version
            src = self;

            nativeBuildInputs = [ node pkgs.esbuild ];

            buildPhase = ''
              runHook preBuild
              if [ ! -d dist ]; then
                find src -name '*.ts' ! -name '*.test.ts' -print0 | xargs -0 \
                  esbuild --outdir=dist --outbase=src --format=esm --platform=node --target=node24
              fi
              runHook postBuild
            '';

            installPhase = ''
              runHook preInstall
              mkdir -p $out/lib/exile-mcp $out/bin
              cp -r package.json LICENSE README.md data skills commands agents .claude-plugin openclaw.plugin.json $out/lib/exile-mcp/
              cp -r dist $out/lib/exile-mcp/dist
              cat > $out/bin/exile-mcp <<EOF
              #!${pkgs.runtimeShell}
              exec ${node}/bin/node $out/lib/exile-mcp/dist/mcp/cli.js "\$@"
              EOF
              chmod +x $out/bin/exile-mcp
              runHook postInstall
            '';

            meta = with pkgs.lib; {
              description = "Path of Exile 2 (1.0) crafting MDP solver, PoB2 auditor, regex compiler, and MCP server";
              homepage = "https://github.com/grayslawson/exile-mcp";
              license = licenses.mit;
              mainProgram = "exile-mcp";
              platforms = platforms.unix;
            };
          };
        });

      apps = forAllSystems (pkgs: {
        default = {
          type = "app";
          program = "${self.packages.${pkgs.system}.default}/bin/exile-mcp";
        };
      });

      devShells = forAllSystems (pkgs: {
        default = pkgs.mkShell {
          packages = [ (pkgs.nodejs_26 or pkgs.nodejs_24) pkgs.nodePackages.pnpm pkgs.typescript ];
        };
      });

      nixosModules.default = { config, lib, pkgs, ... }:
        let
          cfg = config.services.exile-mcp;
          pkg = self.packages.${pkgs.system}.default;
        in
        {
          options.services.exile-mcp = {
            enable = lib.mkEnableOption "ExileMcp PoE2 HTTP MCP & OpenAPI server";
            port = lib.mkOption {
              type = lib.types.port;
              default = 8091;
              description = "Port for the ExileMcp HTTP MCP & OpenAPI server.";
            };
            openFirewall = lib.mkOption {
              type = lib.types.bool;
              default = false;
              description = "Open the firewall port for ExileMcp.";
            };
            environmentFile = lib.mkOption {
              type = lib.types.nullOr lib.types.path;
              default = null;
              description = "Optional environment file containing EXILE_MCP_TOKEN.";
            };
          };

          config = lib.mkIf cfg.enable {
            networking.firewall.allowedTCPPorts = lib.mkIf cfg.openFirewall [ cfg.port ];
            systemd.services.exile-mcp = {
              description = "ExileMcp PoE2 HTTP MCP & OpenAPI Server";
              after = [ "network.target" ];
              wantedBy = [ "multi-user.target" ];
              serviceConfig = {
                ExecStart = "${pkg}/bin/exile-mcp --http --port=${toString cfg.port}";
                EnvironmentFile = lib.mkIf (cfg.environmentFile != null) cfg.environmentFile;
                DynamicUser = true;
                Restart = "on-failure";
                RestartSec = 5;
              };
            };
          };
        };
    };
}

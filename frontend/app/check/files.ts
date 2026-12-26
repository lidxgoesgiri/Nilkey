/** We wrote this workflow. It is nobody's repository. */
export const EXAMPLE = {
  name: 'deploy.yml',
  url: '',
  text: `name: Deploy
on:
  push:
    branches: [main]
jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - run: cargo install --locked stellar-cli
      - run: stellar contract build
      - name: Upgrade the contract
        env:
          DEPLOYER_SECRET: \${{ secrets.DEPLOYER_SECRET }}
        run: |
          HASH=$(stellar contract upload \\
            --wasm target/wasm32v1-none/release/token.wasm \\
            --source "$DEPLOYER_SECRET" --network testnet)
          stellar contract invoke --id "$CONTRACT_ID" \\
            --source "$DEPLOYER_SECRET" --network testnet \\
            -- upgrade --new_wasm_hash "$HASH"`,
};

/** The workflow that a plan gives, without its addresses. scripts/workflows.test.ts compares the two. */
export const withNilkey = (cargoPackage: string) => `name: release
on: { workflow_dispatch: }
permissions: {}
jobs:
  release:
    # The release account trusts this workflow only at this commit.
    uses: lidxgoesgiri/Nilkey/.github/workflows/release.yml@ab2d5343fdf304e3949687c8dcb23549fd5c0617
    permissions: { contents: read, id-token: write, attestations: write }
    with:
      environment: "production"
      account: C...
      contract: C...
      call: upgrade-hash-only
      package: "${cargoPackage}"
`;

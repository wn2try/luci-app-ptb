# luci-app-ptb

English | [简体中文](README.zh-CN.md)

OpenWrt **25.12+** LuCI application for managing `firewall4` (`nftables`) rules that allow LAN devices bypass proxy tool by MAC address.

<img src="screenshot.jpg" />

<br><br>  

## Features

- **OpenWrt 25.12 & `apk` native**: Built with `luci.mk` (`LUCI_PKGARCH:=all`), generating `.apk` packages (`luci-app-ptb` and `luci-i18n-ptb-zh-cn`).
- **Firewall4 & Custom `nftables` Table Integration**: Inserts `return` rules into specified `<family> <table> <chain>` targets (such as `inet fw4` or custom proxy tables like `inet mihomo`, `ip openclash`, etc.):
  ```sh
  # Blacklist mode 
  nft insert rule <family> <table> <chain> ether saddr { <mac1>, <mac2> } counter return comment "ptb-bypass-mac-<comment>"

  # Whitelist mode 
  nft insert rule <family> <table> <chain> ether saddr != { <mac1>, <mac2> } counter return comment "ptb-bypass-mac-<comment>"
  ```
- **Control Bar**:
  - **Enable**: Saves config and inserts `nft` rules.
  - **Disable**: Deletes all `ptb-bypass-mac-*` rules across all `nftables` tables.
  - **Update**: Updates rules from the currently applied ruleset.
  - **Save**: Saves configuration to UCI without running any `nft` command.
- **Device & Table/Chain Management**:
  - Select registered LAN devices or manually enter a MAC address.
  - Specify custom `nftables` tables and add multiple chains (with live autocomplete suggestions for detected tables and their chains; leaving the table box empty defaults to `inet fw4`).
- **Boot, Firewall Reload & Chain Monitor Recovery**:
  - Re-inserts rules for matching tables and chains across the live `nftables` ruleset on startup or `fw4` reload, and when proxy tools recreate target `nftables` chains.

<br><br>  
## Installation on OpenWrt 25.12 (`apk`)

Transfer the built `.apk` packages to your OpenWrt 25.12 device and install:

```sh
apk update
apk add --allow-untrusted ./luci-app-ptb.apk ./luci-i18n-ptb-zh-cn.apk
```

To uninstall:

```sh
apk del luci-app-ptb luci-i18n-ptb-zh-cn
```

<br><br> 
## Building `.apk` Packages

### Option 1: GitHub Actions 

Run manually via **Actions -> Run workflow**, where you can customize the `sdk_arch` tag such as `mediatek-filogic-openwrt-25.12`.

### Option 2: Local OpenWrt 25.12 SDK

```sh
# Inside extracted OpenWrt 25.12 SDK directory
echo "src-link ptb /path/to/luci-app-ptb" >> feeds.conf.default
./scripts/feeds update -a
./scripts/feeds install -a -p ptb
make defconfig
make package/luci-app-ptb/compile V=s
```

Generated `.apk` files will appear under `bin/packages/*/ptb/`.

<br><br>

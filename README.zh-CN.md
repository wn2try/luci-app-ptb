# luci-app-ptb

[English](README.md) | 简体中文  
  
OpenWrt **25.12+** 的 LuCI 应用，用于管理 `firewall4`（`nftables`）规则，让指定 MAC 地址的局域网设备绕过代理。

<br><br>  

## 功能特性

- **原生适配 OpenWrt 25.12 与 `apk`**：基于 `luci.mk`（`LUCI_PKGARCH:=all`）构建，生成 `.apk` 安装包（`luci-app-ptb` 与 `luci-i18n-ptb-zh-cn`）。
- **Firewall4（`nftables`）集成**：向指定的 `inet fw4` 规则链插入 `return` 规则：
  ```sh
  # 黑名单模式
  nft insert rule inet fw4 <chain> ether saddr { <mac1>, <mac2> } counter return comment "ptb-bypass-mac-<comment>"

  # 白名单模式
  nft insert rule inet fw4 <chain> ether saddr != { <mac1>, <mac2> } counter return comment "ptb-bypass-mac-<comment>"
  ```
- **控制按钮栏**：
  - **启用**：保存配置并插入 `nft` 规则。
  - **禁用**：删除 `inet fw4` 中所有以 `ptb-bypass-mac-` 为前缀的规则。
  - **更新**：清理旧规则并重新插入新规则。
  - **保存**：仅将当前输入保存到 UCI 配置，不执行任何 `nft` 命令。
- **设备与规则链管理**：
  - 从已注册局域网设备中选择多个设备，或手动输入 MAC 地址。
  - 可添加多个 `nftables` 规则链名称（支持从当前 `inet fw4` 规则链自动补全提示）。
- **开机与防火墙重载自恢复**：
  - 系统启动或 `fw4` 重载时匹配规则链自动重新插入规则。

<br><br>  
## 在 OpenWrt 25.12 上安装（`apk`）

将编译生成的 `.apk` 安装包上传至 OpenWrt 25.12 设备并执行安装：

```sh
apk update
apk add --allow-untrusted ./luci-app-ptb.apk ./luci-i18n-ptb-zh-cn.apk
```

卸载：

```sh
apk del luci-app-ptb luci-i18n-ptb-zh-cn
```

<br><br> 
## 编译 `.apk` 安装包

### 方式一：GitHub Actions

在 **Actions -> Run workflow** 手动触发并自定义 `sdk_arch` 标签，例如 `mediatek-filogic-openwrt-25.12`。

### 方式二：本地 OpenWrt 25.12 SDK 编译

```sh
# 在解压后的 OpenWrt 25.12 SDK 目录中执行
echo "src-link ptb /path/to/luci-ptb" >> feeds.conf.default
./scripts/feeds update -a
./scripts/feeds install -a -p ptb
make defconfig
make package/luci-app-ptb/compile V=s
```

编译生成的 `.apk` 文件将输出在 `bin/packages/*/ptb/` 目录下。

<br><br>

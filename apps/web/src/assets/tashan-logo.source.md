# 他山官方 Logo

来源：https://world.tashan.chat/media/logo_complete.svg

2026-10-20 核对官网导航中的 `<img alt="他山">`，其实际 src 为上述地址。`tashan-logo.svg` 保持官网原文件字节不变，包含全部渐变和内嵌资源，没有外部引用或脚本。

SHA-256：`e2f761369bebac829739b01fa6840cd3add742119c1f385801f2c8ebbe52de1c`。

页面实际使用 `tashan-mark.webp`：由 `scripts/optimize-logos.mjs` 从上述原文件裁出左侧图形标识（原 viewBox 横向 0–300），宽 240px，约 6.5 KB；原文件仅作来源留存，不进入构建产物。`TashanLogo.jsx` 按同一视口显示该图形，导航按钮的文字和无障碍名称为「他山科研生态」。原商标归相应权利人所有，不将其声明为图研自有图标。

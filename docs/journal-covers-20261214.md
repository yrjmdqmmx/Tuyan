# 期刊书架封面来源台账 · 2026-12-14

本次补入 28 张图片并替换 2 张缩略图。60 个条目中，45 个使用期次封面或官方展示图（75%），1 个保留用户指定的图片，14 个使用排印封面。图片合计覆盖 46 项（76.7%）。规则版本仍为 `2026-12-14.v13`，采集封面不改变规则的核验日期和状态。

| 范围 | 有图 | 保留排印 | 本次入库的 WebP 字节数 |
| --- | ---: | ---: | ---: |
| 新增国际期刊 | 15 | 0 | 515,794 |
| 新增中文期刊或系列 | 7 | 0 | 128,230 |
| 既有心理学期刊换图 | 2 | 0 | 14,988 |
| 其余既有期刊 | 16 | 0 | 未更换 |
| 国际会议 | 6 | 1 | 264,934 |
| 出版集团通用基线 | 0 | 9 | 0 |
| 科研场景参考模板 | 0 | 4 | 0 |

本次 30 个 WebP 共 923,946 字节，移除两张已无引用的旧图共 4,932 字节。整个封面目录从 732,298 增至 1,651,312 字节，净增 919,014 字节。与[上一份台账](journal-covers-20261017.md)相比，本次统计也包含既有的 Nature 封面。PLOS ONE 沿用用户指定的 PLOS Medicine 图片，单列为 `user-provided`，不计入官方来源。

## 核验与使用边界

- 日期均按图上卷期、官方目录或同一期文章记录核对。会议手册注明届次，历史图仅作识别。出版商商品页和“当期”链接可能换图，复核时以本次哈希为准。
- [原始记录](../apps/web/src/data/journal-books.json)逐条保存来源页、下载地址、采集日期、卷期、尺寸、完整哈希及使用说明。下表尺寸和字节数均为[本地 WebP](../apps/web/public/journal-covers/)实测值。期次封面记为 `issue`，官方展示图、会议手册及论文集展示封面记为 `official-display`。
- 本次素材仅作本地开发识别展示，版权归原权利人。公开页面可访问不代表取得独立再分发授权，论文开放许可也不能推及封面。公开分发前仍需确认使用权。
- 遇到 403、人机验证、登录或口令要求时停止该入口的采集。Science 和 PNAS 来自封面论文作者的中科院研究机构。Cell 和 The Lancet 来自出版商商店。NEJM 采用公开索引的 2017 年历史资料，未采用要求口令的新版资料。

## 新增国际期刊

| 书架条目 | 素材类型与期次或届次 | 官方来源与实物 | 尺寸（px） | 字节 |
| --- | --- | --- | ---: | ---: |
| [Science](../apps/web/public/journal-covers/science.ae7318c755.webp) | 期次 · Volume 391 · Issue 6791 · 2026-03-19 | [中科院分子植物科学卓越创新中心](https://cemps.cas.cn/kyjz/kyjz2026/202603/t20260319_8161832.html) · [卷期](https://pubmed.ncbi.nlm.nih.gov/41855340/) · [原图](https://cemps.cas.cn/kyjz/kyjz2026/202603/W020260319718462547416.png) | 503 × 640 | 61,556 |
| [Cell](../apps/web/public/journal-covers/cell.5d5b7145eb.webp) | 期次 · Volume 189 · Issue 22 · 2026-10-29 | [Elsevier Shop](https://shop.elsevier.com/journals/cell/0092-8674) · [卷期](https://pubmed.ncbi.nlm.nih.gov/42956717/) · [原图](https://secure-ecsd.elsevier.com/covers/80/Tango2/largest/00928674.jpg) | 269 × 350 | 18,414 |
| [PNAS](../apps/web/public/journal-covers/pnas.c8b6de5e23.webp) | 期次 · Volume 121 · Issue 43 · 2024-10-22 | [中科院深海科学与工程研究所](https://www.idsse.ac.cn/yjjz/2024/202505/t20250509_7648626.html) · [原图](https://www.idsse.ac.cn/yjjz/2024/202505/W020250509389500682800.jpg) | 477 × 640 | 37,260 |
| [The Lancet](../apps/web/public/journal-covers/lancet.134874021a.webp) | 期次 · Volume 408 · Issue 10567 · 2026-11-07 | [Elsevier Shop](https://shop.elsevier.com/journals/the-lancet/0140-6736) · [卷期](https://pubmed.ncbi.nlm.nih.gov/42950876/) · [原图](https://secure-ecsd.elsevier.com/covers/80/Tango2/largest/01406736.jpg) | 270 × 350 | 13,048 |
| [NEJM](../apps/web/public/journal-covers/nejm.484778912f.webp) | 期次 · Volume 368 · Issue 18 · 2013-05-02 | [NEJM Group 2017 年美国版公开资料，第 3 页](https://www.nejmadsales.org/wp-content/uploads/2017-US-Media-Kit.pdf#page=3) · [卷期](https://pubmed.ncbi.nlm.nih.gov/23635051/) | 220 × 280 | 11,360 |
| [JAMA](../apps/web/public/journal-covers/jama.f9c715d1b9.webp) | 期次 · Volume 333 · Issue 1 · 2025-01-07 | [JAMA Network 2026 年公开目录，第 4 页](https://cdn.jamanetwork.com/DocumentLibrary/Marketing/jn-rate-catalog-2026.pdf#page=4) · [卷期](https://jamanetwork.com/journals/jama/issue/333/1) | 363 × 485 | 26,996 |
| [The BMJ](../apps/web/public/journal-covers/bmj.637ebf8b08.webp) | 期次 · Volume 391 · Issue 8475 · 2025 年气候特刊 | [BMJ Group 可持续发展专题](https://bmjgroup.com/about-us/sustainability/) · [卷期](https://www.bmj.com/content/391/8475) · [原图](https://bmjgroup.com/wp-content/uploads/2026/08/2025-climate-issue-cover.jpg) | 360 × 480 | 35,006 |
| [Nature Communications](../apps/web/public/journal-covers/nature-communications.1b360f0c8a.webp) | 官方展示图，无卷期 | [Nature Portfolio 日本官网](https://www.natureasia.com/ja-jp/ncomms/) · [原图](https://www.natureasia.com/static/common/ncomms/img/ncomms-cimage.jpg) | 483 × 640 | 48,636 |
| [Nature Medicine](../apps/web/public/journal-covers/nature-medicine.661a09f202.webp) | 期次 · Volume 32 · Issue 12 · 2026-12 | [Nature Medicine 当期目录](https://www.nature.com/nm/volumes/32/issues/12) · [原图](https://media.springernature.com/w440/springer-static/cover-hires/journal/41591/32/12) | 440 × 584 | 75,734 |
| [Nature Methods](../apps/web/public/journal-covers/nature-methods.326af2d0c3.webp) | 期次 · Volume 23 · Issue 12 · 2026-12 | [Nature Methods 当期目录](https://www.nature.com/nmeth/volumes/23/issues/12) · [原图](https://media.springernature.com/w440/springer-static/cover-hires/journal/41592/23/12) | 440 × 584 | 32,898 |
| [JACS](../apps/web/public/journal-covers/jacs.f278c2bc29.webp) | 期次 · Volume 140 · Issue 44 · 2018-11-07 | [ACS Axial 期刊页](https://axial.acs.org/journal/jacsat) · [原图](https://cdn.sanity.io/images/x3tdws7z/production/870d166aa7307df49e0182d9417faecaf682ca53-442x587.jpg) | 442 × 587 | 29,658 |
| [Angewandte Chemie Int. Ed.](../apps/web/public/journal-covers/angewandte-chemie.23fe37bd32.webp) | 期次 · Volume 52 · Issue 34 · 2013 | [Wiley · Advanced Science News](https://www.advancedsciencenews.com/from-carrots-to-flat-screens-125-yrs-liquid-crystals/) · [原图](https://www.advancedsciencenews.com/wp-content/uploads/2013/08/anie_cover_2013_34.jpg) | 300 × 384 | 20,966 |
| [Advanced Materials](../apps/web/public/journal-covers/advanced-materials.2f862502d0.webp) | 期次 · Volume 29 · Issue 14 · 2017 | [Wiley · Advanced Science News](https://www.advancedsciencenews.com/120-years-zhejiang-university/) · [原图](https://www.advancedsciencenews.com/wp-content/uploads/2017/05/ASN_OFC.jpg) | 447 × 600 | 40,610 |
| [Physical Review Letters (PRL)](../apps/web/public/journal-covers/prl.f0a41f976f.webp) | 期次 · Volume 137 · Issue 24 · 2026-12-11 | [APS 期次目录 · Front Cover (print)](https://journals.aps.org/prl/issues/137/24) · [PDF](https://journals.aps.org/prl/issues/137/24/deliverables/front-cover/print) | 514 × 640 | 27,228 |
| [Environmental Science & Technology (ES&T)](../apps/web/public/journal-covers/est.1233a9dda0.webp) | 官方展示图，无卷期 | [ACS Axial 期刊页](https://axial.acs.org/journal/esthag) · [原图](https://cdn.sanity.io/images/x3tdws7z/production/61fc9d29aabd3f0165cb4964a1fbf6ad9fbbb231-299x397.jpg) | 299 × 397 | 36,424 |

Nature Medicine 图像署名 Davide Bedognetti，设计 Marina Spence。Nature Methods 图像署名 Chiara Ricci-Tam，设计 Thomas Phillips。Angewandte Chemie 使用图上标明的英文版第 52 卷，配文提及的第 125 卷对应德文版。

## 新增中文期刊与系列

| 书架条目 | 素材类型与期次或届次 | 官方来源与实物 | 尺寸（px） | 字节 |
| --- | --- | --- | ---: | ---: |
| [科学通报](../apps/web/public/journal-covers/chinese-science-bulletin.c9721a9b77.webp) | 期次 · 2026 年第 71 卷第 35 期 | [中国科学杂志社期刊列表](https://www.scichina.com/miniPlat/viewDetail/journalList?abbreviated=scp) · [原图](https://www.scichina.com/img/issue/2130232607303143424) | 234 × 314 | 20,810 |
| [中国科学（系列）](../apps/web/public/journal-covers/scientia-sinica.2039cbde70.webp) | 期次 · 《中国科学：化学》2026 年第 56 卷第 11 期 | [中国科学杂志社期刊列表](https://www.scichina.com/miniPlat/viewDetail/journalList?abbreviated=scp) · [原图](https://www.scichina.com/img/issue/2125469294547570688) | 234 × 312 | 23,472 |
| [计算机学报](../apps/web/public/journal-covers/chinese-journal-of-computers.f677070cac.webp) | 期次 · 2025 年第 48 卷第 1 期 | [中科院计算技术研究所](https://ict.cas.cn/xscbw/jsjxb/) · [原图](https://ict.cas.cn/xscbw/jsjxb/201811/W020250312537111449820_ORIGIN.jpg) | 315 × 432 | 18,976 |
| [软件学报](../apps/web/public/journal-covers/journal-of-software.511130e724.webp) | 期次 · 2026 年第 37 卷第 12 期 | [《软件学报》官网](https://www.jos.org.cn/jos/home) · [原图](https://www.jos.org.cn/uploadfile/cover/jos/2026_12_small.jpg) | 456 × 640 | 15,776 |
| [中华医学杂志（中华医学会系列）](../apps/web/public/journal-covers/national-medical-journal-of-china.1a17030ab4.webp) | 期次 · 2014 年第 94 卷第 1 期 · 2014-01-07 | [中华医学会杂志社 · 期刊风采](https://www.cmaph.org/qkfc/index.htm) · [原图](https://www.cmaph.org/imgusource.jspx?u=/u/cms/guanwang/201911/210940504phz.png) | 253 × 336 | 11,002 |
| [经济研究](../apps/web/public/journal-covers/economic-research-journal.01214f6de7.webp) | 期次 · 2025 年第 60 卷第 1 期 | [《经济研究》官网](https://erj.ajcass.com/) · [原图](https://erj.ajcass.com/img/fm.4d01d2ee.jpg) | 500 × 640 | 19,092 |
| [管理世界](../apps/web/public/journal-covers/management-world.d8087cc0d9.webp) | 期次 · 2026 年第 42 卷第 12 期 | [《管理世界》官网](http://www.mwm.net.cn/web/) · [原图](http://www.mwm.net.cn/common/fs/GetDocPictureUrl/?docid=6334) | 493 × 640 | 19,102 |

《中国科学》系列以《中国科学：化学》的第 56 卷第 11 期作代表，其他分刊有各自的封面。《中华医学杂志》选用杂志社展示的中文刊，不能代表整个系列的统一封面。《经济研究》取官网列表和检索页引用的历史期次图。《管理世界》仅核验了 HTTP 来源，浏览器加载本地图片。

## 心理学期刊换图

| 书架条目 | 素材类型与期次或届次 | 官方来源与实物 | 尺寸（px） | 字节 |
| --- | --- | --- | ---: | ---: |
| [心理学报](../apps/web/public/journal-covers/acta-psychologica-sinica.6bd96685b4.webp) | 期次 · 2021 年第 53 卷第 2 期 | [中科院心理所 · 学术期刊](https://psych.cas.cn/journal/) · [原图](https://psych.cas.cn/journal/xlxb/images/P020220323351604986485.jpg) | 250 × 328 | 7,098 |
| [心理科学进展](../apps/web/public/journal-covers/advances-psychological-science.a53b0ef173.webp) | 期次 · 2021 年第 29 卷第 2 期 | [中科院心理所 · 学术期刊](https://psych.cas.cn/journal/) · [原图](https://psych.cas.cn/journal/xlkxjz/images/P020220323353523208094.jpg) | 250 × 328 | 7,890 |

[《心理学报》当期目录](https://journal.psych.ac.cn/xlxb/CN/0439-755X/current.shtml)和[《心理科学进展》当期目录](https://journal.psych.ac.cn/xlkxjz/CN/1671-3710/current.shtml)所用缩略图分别为 113 × 159 和 110 × 155。中科院心理所总览提供两张 250 × 328 的历史封面，宽度均超过旧图两倍。保留原尺寸与书脊，未插值放大。

## 国际会议

| 书架条目 | 素材类型与期次或届次 | 官方来源与实物 | 尺寸（px） | 字节 |
| --- | --- | --- | ---: | ---: |
| [CVPR / ICCV](../apps/web/public/journal-covers/cvpr.579b6cd09c.webp) | CVPR 2026 丹佛主会议日程册 | [CVPR 2026 官网](https://cvpr.thecvf.com/Conferences/2026) · [PDF](https://media.eventhosts.cc/Conferences/CVPR2026/CVPR_main_conf_2026_15.pdf) | 495 × 640 | 75,840 |
| [NeurIPS](../apps/web/public/journal-covers/neurips.4ecd0eb473.webp) | NeurIPS 2019 温哥华会议手册 | [NeurIPS 2019 官网](https://neurips.cc/Conferences/2019) · [PDF](https://media.neurips.cc/Conferences/NeurIPS2019/NeurIPS_Conference_Book_2019.pdf) | 495 × 640 | 46,254 |
| [ICML](../apps/web/public/journal-covers/icml.e1446fe225.webp) | ICML 2017 悉尼会议手册 | [ICML 2017 官网](https://icml.cc/Conferences/2017) · [PDF](https://media.nips.cc/Conferences/ICML2017/ICML-2017-Conference-Book.pdf) | 495 × 640 | 38,396 |
| [ACL / EMNLP (ARR)](../apps/web/public/journal-covers/acl.633a317ac5.webp) | ACL 2023 多伦多会议手册 | [ACL 2023 官网](https://2023.aclweb.org/program/) · [PDF](https://2023.aclweb.org/downloads/acl2023-handbook-v3.pdf) | 452 × 640 | 29,312 |
| [AAAI](../apps/web/public/journal-covers/aaai.16a8db8a73.webp) | AAAI-26 新加坡论文集，第 40 卷第 1 期 | [AAAI Press 卷期页](https://ojs.aaai.org/index.php/AAAI/issue/view/683) · [原图](https://ojs.aaai.org/public/journals/2/AAAI26Proceedings-Cover.jpg) | 494 × 640 | 62,116 |
| [ACM CHI / SIGCONF](../apps/web/public/journal-covers/acm-chi.9aa4e9dbc4.webp) | CHI 2019 格拉斯哥会议手册 | [ACM CHI 2019 官网](https://chi2019.acm.org/for-attendees/print-programmes/) · [PDF](https://chi2019.acm.org/wp-content/uploads/2019/04/CHI2019-Full-Program.pdf) | 495 × 640 | 13,016 |

共用规则的条目选取其中一届会议的真实封面。CVPR、ACL 和 CHI 的手册分别对应表中会议，不代表 ICCV、EMNLP 或全部 SIGCONF 文集。

## 图像处理和复核

- 普通图片的 `assetUrl` 指向原图。PDF 素材的 `assetUrl` 指向公开原文件，`originalSha256` 对应下载的完整文件，便于直接复算。PDF 原件不随客户端分发。
- NEJM 和 JAMA 的封面是 PDF 中独立嵌入的整张 JPEG。分别取第 3 页图像对象 96 和第 4 页图像对象 17，按原色彩空间解码。嵌入 JPEG 的 SHA-256 另记在各自的 `note`。没有从合成页面截图或截取局部。
- Physical Review Letters 使用印刷封面 PDF 的整页，保留印刷标记。CVPR、NeurIPS、ICML、ACL、CHI 均使用官方手册的完整首页。用 Poppler 将这些页面按原比例渲染到长边 1,280 px。
- 使用 Sharp 以 `fit: inside`、`withoutEnlargement: true`、长边上限 640 px 转换，WebP 质量 84，压缩级别 6。无裁剪、拉伸、改字或生成补绘。文件名后缀取 WebP 的 SHA-256 前 10 位。
- 书架和详情按实测宽高比完整显示图片。已有排印刊名和书脊标识保留作加载失败时的回退。客户端的 `cover` 只包含 `src`、`width`、`height`，全局搜索只取别名。

## 保留排印封面的 14 项

以下是本次核验所见，访问失败只说明该入口当时不可用。

| 条目 | 核验入口 | 保留理由 |
| --- | --- | --- |
| ICLR | [ICLR 2026 论文集](https://proceedings.iclr.cc/paper_files/paper/2026) | 论文集提供论文索引，未显示独立封面。[新闻资料](https://iclr.cc/Conferences/2026/Press)为横向标识与文字资料，未找到合适的完整竖版会刊。 |
| Springer Nature 通用规范 | [Springer Nature 作者中心](https://www.springernature.com/gp/authors) | 页面展示出版服务与品牌标识。具体刊名的封面只用于对应期刊。 |
| Elsevier (ScienceDirect) 通用规范 | [Elsevier](https://www.elsevier.com/) | 首页以横向品牌标识与栏目配图为主，单刊商品图无法代表整个 ScienceDirect 刊群。 |
| Wiley 通用规范 | [Wiley · Advanced Science News](https://www.advancedsciencenews.com/) | 作者服务入口重定向后连接失败，公开专题中的封面对应具体刊名，站点标识为横版。 |
| ACS（美国化学会）通用规范 | [ACS Axial](https://axial.acs.org/) | 期刊门户本次返回 403。Axial 展示单刊封面及横版文章配图，未取得集团通用竖版封面。 |
| IEEE Transactions / 期刊通用 | [IEEE Author Center](https://journals.ieeeauthorcenter.ieee.org/) | 五张刊群展示图均为 384 × 216 的横向拼图，包含设备及多本期刊。完整缩放后刊名过小。 |
| APS（Physical Review 系列）通用规范 | [Physical Review Journals](https://journals.aps.org/) | 门户分别展示 PRL、PRX 等单刊的当期图，未见适用整个系列的统一封面。 |
| RSC（英国皇家化学会）通用规范 | [RSC Publishing 博客](https://blogs.rsc.org/) | 主站本次返回 403。公开博客采用 940 × 100 的横幅，未取得完整竖版刊群图。 |
| MDPI 通用规范 | [MDPI](https://www.mdpi.com/) | 主站和[官方博客](https://blog.mdpi.com/)本次均返回 403，无法核验适用的官方竖图。 |
| Taylor & Francis 通用规范 | [Taylor & Francis 作者服务](https://authorservices.taylorandfrancis.com/publishing-your-research/making-your-submission/submit-electronic-artwork/) | 相关页面有品牌标识与人物插画，未见能代表刊群的竖版封面。 |
| 国家自然科学基金（NSFC）申请书 | [自然科学基金委申请通告](https://www.nsfc.gov.cn/p1/3381/2824/99667.html) | 对应申请书场景。通知与申请表没有统一的期刊封面。 |
| 学位论文通用规范（GB/T 7713.1） | [国家标准信息页](https://openstd.samr.gov.cn/bzgk/std/newGbInfo?hcno=36C05B5738C54D42B4B262525320B52F) | 对应学位论文写作规范。标准文件封面不能代表不同院校的学位论文。 |
| 学术海报 / 答辩汇报通用 | [NIH 海报培训页](https://www.training.nih.gov/creating-a-scientific-poster/) | 参考页此次返回 403。该项覆盖海报与答辩两种场景，无对应的单一期刊或会议。 |
| arXiv / bioRxiv 预印本通用 | [arXiv 投稿帮助](https://info.arxiv.org/help/submit_tex.html) | 覆盖两个预印本平台，未见二者共用的正式封面，单一平台的标识会误导归属。 |

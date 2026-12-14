<p align="center">
  <img src="docs/images/icon.png" width="112" alt="Flork 图标">
</p>

<h1 align="center">Flork 赌石摊</h1>

<p align="center">
  一个住在你桌面右下角的赌石摊小老板。<br>
  自己进货、打灯看石、开切割机，再一刀一刀雕成品。<br>
  切出帝王绿当场起飞，切垮了头顶飘乌云。
</p>

<p align="center">
  <a href="https://github.com/1019zita/flork-jade-stall/releases/latest"><b>⬇️ 下载 Windows 版</b></a>
  &nbsp;·&nbsp;
  <a href="https://1019zita.github.io/flork-jade-stall/"><b>🌐 网页里先围观</b></a>
  &nbsp;·&nbsp;
  <a href="#english">English</a>
</p>

<p align="center">
  <img src="docs/images/cutting.gif" width="640" alt="Flork 切开一块石头，切出帝王绿，举手欢呼">
</p>

## 它每天在干嘛

你上班，它也上班。摊子支在任务栏上面，不占你的窗口：

<table>
  <tr>
    <td align="center"><img src="docs/images/flashlight.png" width="400" alt="打手电看石"><br>打手电看石，透光什么颜色心里有数</td>
    <td align="center"><img src="docs/images/waiting.png" width="400" alt="坐凳子等客"><br>没客人就坐凳子上晃腿等客</td>
  </tr>
  <tr>
    <td align="center"><img src="docs/images/showoff.png" width="400" alt="展示成品"><br>成品出来了，必须嘚瑟一下</td>
    <td align="center"><img src="docs/images/doze.png" width="400" alt="打瞌睡"><br>忙完了就地打盹</td>
  </tr>
</table>

- **一整套营业流程**：进货 → 看石 → 擦窗 → 切石 → 一道道加工 → 摆出来展示 → 换下一块。
- **每块石头都是开盲盒**：13 种结果，从帝王绿、高冰玻璃种、紫罗兰春、黄加绿，到白灰废料和一刀下去全是裂。
- **19 道配方、15 种器型**：手镯、无事牌、平安扣、水滴、叶子、福豆、蛋面镶金戒指、珠串、貔貅、白菜……废料它会默默扫掉，然后难过一会儿。
- **自己找乐子**：吹口哨、伸懒腰、东张西望、挥手、溜达、打瞌睡，眼睛还会跟着你的鼠标转。

## 怎么跟它玩

其实不用管它，它自己会忙。如果你手痒：

| 你做的事 | 它的反应 |
|---|---|
| 鼠标停在它头上 | 被摸头，眯眼脸红 |
| 点它一下 | 被戳了。多戳几下，脾气是会上来的 |
| 按住它拖 | 被拎起来满屏甩；松手就扔出去，落在摊位外面会嘟囔着自己走回来 |
| 按住桌子或凳子左右拖 | 整个摊位挪窝，下次打开还在那儿 |
| 右键托盘图标 →「退出 FlorkPet」 | 收摊下班 |

鼠标不在它身上时，整个窗口对鼠标是透明的：点击直接穿到下面的桌面和窗口，不耽误干活。

<details>
<summary>🤫 隐藏入口（剧透）</summary>

<br>

连点摊位前那块 “browse freely” 小招牌 **5 下**，会弹出 Flork 控制台：

- **营业**：13 种结果分支可以单独挑出来看样张（原石 → 打灯 → 擦窗 → 切开 → 每种成品）；点一下，它就当场换成这块料。还能指定做成什么、一步步推营业流程，或者快进 ×6 看它一口气做完。
- **闲置**：吹口哨、伸懒腰、晃腿、打瞌睡……和营业分开放。
- **表情**：十几种表情随便换。
- **设置**：像素风、线条抖动、省电开关，还有运行状态。

<p align="center"><img src="docs/images/control-panel.png" width="640" alt="Flork 控制台：挑结果分支、看样张、指定成品"></p>

再连点 5 下，或者点右上角的 ×，就收起来。

</details>

## 下载安装

1. 到 [Releases](https://github.com/1019zita/flork-jade-stall/releases/latest) 下载 `FlorkPet_0.1.0_x64-setup.exe`。
2. 双击安装。装在当前用户下，不用管理员权限。
3. 没买代码签名证书，Windows 可能会弹「Windows 已保护你的电脑」：点「更多信息 → 仍要运行」。

需要 Windows 10 或 11。画面靠系统的 WebView2 渲染：Windows 11 自带；Windows 10 如果没有，安装程序会自动下载。

不想装？[网页版](https://1019zita.github.io/flork-jade-stall/)可以直接看它营业（网页里没有桌面穿透，就是个网页里的摊子）。
想直接指挥它，就打开[一进来就带控制台的网页版](https://1019zita.github.io/flork-jade-stall/?dev)：挑结果分支、让它切石、换料、换表情。

## 为什么它动得这么“活”

这个项目一开始走的是逐帧动画：画一帧、拼一帧，拼了好几个月，Flork 还是像个提线木偶，细节也老是对不上。后来干脆推倒重来：

- **没有一帧是提前画好的。** Flork 的身体是一组参数：重心、头、手、脚、表情。每秒算 120 次物理，画面现算现画，所以它随时能被打断，还能自然接上下一个动作。
- **一块石头只抽一次签。** 进货时就把这块料的皮壳、种水、绿色分布、雾和裂随机定好。打灯的透光、擦出来的窗、切开的切面、最后成品的颜色，全是从同一块料里算出来的，不会出现「打灯透绿、切开干白」这种穿帮。成品取走以后，料上还会留下同样形状的洞。
- **发呆时很省电。** 画面只在看得出变化时才重画：坐着发呆时 CPU 占用大约是一直满帧画的四成，动起来照样 60 帧。

细节见 [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md)。

## 从源码跑起来

需要 [Node.js](https://nodejs.org/) 22+、[pnpm](https://pnpm.io/)、[Rust](https://www.rust-lang.org/tools/install)（Windows 上用 MSVC 工具链），以及 Windows 10/11。

```bash
pnpm install
pnpm tauri dev      # 桌面版：全屏透明窗口
pnpm dev            # 只开网页版：http://localhost:1420
pnpm test           # 跑测试
pnpm tauri build    # 打安装包，产物在 src-tauri/target/release/bundle/nsis/
```

开发模式下控制台一开始就是打开的。网页版还有几个彩蛋参数：

| 网址参数 | 作用 |
|---|---|
| `?dev` | 一进来就打开控制台 |
| `?stone=imperial_round` | 指定这块料（13 种 id 见 [catalog.ts](src/living/jade/catalog.ts)） |
| `?still` | 让它别自己动，只听你指挥 |
| `?gallery` | 表情大全 |
| `?jade` | 13 种料从看石、开窗、切面到成品的对照表 |
| `?style=pixel` | 像素风 |
| `?debug` | 显示骨架和命中框 |

## 目录

```
src/living/
  rig/        身体：参数 → 几何（软管四肢，膝盖朝嘴那边弯）
  motion/     运动：二阶动力学、重心、手脚目标、动作协程、表情
  behavior/   大脑：无聊、困、被戳了几下 → 接下来干嘛
  jade/       玉料：单次抽样、13 种结果、19 道配方、成品形状
  scene/      摊位、道具、凳子、特效
  render/     Canvas 画家，外加省电用的“画面签名”
  app/        主循环、帧节拍、窗口与鼠标
  devtools/   控制台、表情和玉料图鉴
src/shell/    窗口外壳：Tauri / 浏览器（穿透、光标）
src-tauri/    Rust：铺满工作区、后端光标流、托盘
tests/living/ 测试：运动不变量、营业全流程、膝盖朝向、省电前后画面一致……
assets/props/ 手绘道具图
```

## 已知小毛病

- 只在当前这块显示器上活动，甩不到副屏上；
- 125%、150% 缩放没仔细测过；
- 没有声音；
- 貔貅长得比较抽象。

欢迎提 issue 吐槽，或者直接 PR。

## 许可证

- 代码：[MIT](LICENSE)
- `assets/props/` 里的手绘道具图：[CC BY-NC 4.0](assets/props/LICENSE.md)，可以转载、改编，请注明出处，不可商用。

---

<a id="english"></a>

## English

**Flork's Jade Stall** is a tiny desktop pet for Windows. Flork runs a jade-gambling stall on top of your taskbar: it restocks rough stones, checks them with a flashlight, grinds a window, cuts them open and carves whatever it finds into bangles, pendants, rings or a jade cabbage. Imperial green makes it cheer; a cracked dud gets a rain cloud.

- Get the installer from [Releases](https://github.com/1019zita/flork-jade-stall/releases/latest), or [watch it in your browser](https://1019zita.github.io/flork-jade-stall/) ([with the control panel open](https://1019zita.github.io/flork-jade-stall/?dev)).
- Hover its head to pet it, click to poke it, drag it to pick it up and fling it across the screen, drag the table to move the stall. Quit from the tray icon.
- Psst: tap the little "browse freely" sign five times for a hidden control panel. Pick any of the 13 outcomes, see every stage and product, and make Flork work through it (or fast-forward ×6).
- Nothing is pre-drawn: the body is a set of parameters simulated at 120 Hz and drawn on a canvas every frame. Each stone is sampled once, so the flashlight glow, the window, the cut face and the finished piece always agree.
- Build from source: `pnpm install && pnpm tauri dev` (Node 22+, pnpm, Rust).

Code is MIT; the hand-drawn props in `assets/props/` are CC BY-NC 4.0.

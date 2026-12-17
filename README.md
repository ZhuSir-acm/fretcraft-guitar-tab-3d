# 弦谱工坊（FretCraft）

**弦谱工坊（FretCraft）** 是一款集 **音视频智能扒谱、六线谱同步编辑、Three.js 3D 吉他与虚拟乐手同步演奏、1280×720 音画视频导出** 于一体的全栈 Web 应用。

---

## 核心功能

- **音视频智能扒谱（AI + 本地 DSP 双引擎）**
  - 支持拖入或上传 MP4 / MOV / WebM 视频及 WAV / MP3 / M4A 音频（自动截取前 45 秒核心段落），或一键加载内置测试采样。
  - **本地声学快速扒谱（DSP）**：纯浏览器端单声道解码、160 段波形与起音标注、非对称 RMS 能量通量起音检测 + YIN 基频识别，无须联网或 API Key 即可生成六线谱。
  - **AI 智能识谱（Gemini 多模态）**：通过后端代理接口 `/api/transcribe-tab` 联合音频与本地 DSP 提示，精准识别多声部和弦、左右手指法与演奏技巧。
- **3D 吉他舞台与坐姿人物同步演奏**
  - 基于 Three.js 构建 12+ 组件的原声民谣吉他（含 6 根高对比度粗细递增琴弦、同步震动发光光晕、变调夹实体模型、音孔拨弦闪烁环、四指按弦与五指持发光拨片动作）。
  - 内置坐姿 3D 吉他手人物模型，具备节拍律动与零堆分配两骨逆向运动学（2-Bone IK）手臂驱动，精准追踪手腕锚点（支持开关隐藏人物）。
  - 支持 `0.5x` / `0.75x` / `1x` / `1.25x` 倍速、节拍器、3 种漆面（云杉原木 / 午夜黑檀 / 复古日落）、4 组平滑机位（全景视角 / 指板特写 / 音孔拨弦 / 练琴俯视）与禅模式（`H` 键）。
- **六线谱同步编辑器与 Web Audio 原声合成**
  - 支持修改 BPM（40–200）、变调夹（0–12 品）、增删小节、编辑和弦名及 8 种演奏技巧（普通、击弦 `h`、勾弦 `p`、滑弦 `/`、推弦 `b`、揉弦 `~`、闷音 `PM`、泛音 `<>`）。
  - 纯 Web Audio API 多复音原声吉他合成器实时发声，支持 `Space` 快捷播放与 `localStorage` 自动保存。
- **曲库与 3D 视频导出**
  - 内置 4 首示范曲目，支持标准 6 行文本六线谱（ASCII Tab）双向解析/导出及 `.fretcraft.json` 下载。
  - 支持 `1280×720` 30fps WebM 高清音画视频实时录制导出，可选叠加底部实时小节、和弦与指法字幕条。

---

## 项目目录结构

> **核心代码都在 `src/` 与根目录 `server.ts` 中：**

```text
├── server.ts                       # Express 后端服务、Vite 中间件与 /api/transcribe-tab 接口
├── index.html                      # 前端 HTML 入口
├── package.json                    # 依赖与脚本配置
├── vite.config.ts                  # Vite 构建配置
├── tsconfig.json                   # TypeScript 配置
├── .env.example                    # 环境变量模板（GEMINI_API_KEY / APP_URL）
├── docs/                           # 项目文档
│   ├── 01-项目选题开题报告.md
│   ├── 02-项目需求规格说明书.md
│   └── 03-用户使用手册.md
└── src/                            # 前端核心源码
    ├── App.tsx                     # 应用主框架、播放调度与状态持久化
    ├── main.tsx                    # React 挂载入口
    ├── index.css                   # 全局样式与 Tailwind CSS v4
    ├── types/tab.ts                # 乐谱、小节、音符与技巧类型定义
    ├── data/presetTabs.ts          # 内置 4 首精选示范曲谱
    ├── components/                 # 页面与交互组件
    │   ├── TopNav.tsx              # 顶部导航栏
    │   ├── GuitarViewport3D.tsx    # 3D 演奏视口与可折叠底部控制坞
    │   ├── TablatureTimeline.tsx   # 六线谱同步轨道与编辑器
    │   ├── VideoTranscribeView.tsx # 视频/音频上传、波形分析与双模扒谱页
    │   ├── LibraryView.tsx         # 曲库管理与 ASCII Tab 导入/导出页
    │   └── VideoExportModal.tsx    # 1280x720 WebM 视频录制导出弹窗
    ├── three/                      # Three.js 3D 场景与人物引擎
    │   ├── GuitarSceneManager.ts   # 吉他建模、琴弦物理震动、左右手动画与相机控制
    │   └── GuitaristRig.ts         # 坐姿 3D 吉他手人物模型与两骨 IK 驱动
    └── utils/                      # 核心算法与音频模块（附单元测试）
        ├── audioDsp.ts             # WAV 编码、RMS 通量起音检测与 YIN 基频识别
        ├── musicTheory.ts          # 十二平均律映射、指法分配、时间轴与 ASCII 解析
        ├── characterKinematics.ts  # 两骨解析 IK 与人物节拍律动数学函数
        └── guitarSynth.ts          # Web Audio API 复音原声吉他合成器
```

---

## 本地运行与测试

### 1. 安装依赖
```bash
npm install
```

### 2. 配置环境变量（可选）
如需启用云端 **AI 智能识谱** 功能，请复制 `.env.example` 为 `.env` 并填入 Gemini API Key（不配置仍可使用全部 3D 演奏、编辑、导出与**本地 DSP 扒谱**功能）：
```bash
cp .env.example .env
# 在 .env 中填写 GEMINI_API_KEY="你的密钥"
```

### 3. 启动开发服务器（端口 3000）
```bash
npm run dev
```
启动后在浏览器访问 `http://localhost:3000`。

### 4. 构建与单元测试
```bash
# 类型检查与生产构建
npm run lint
npm run build

# 运行核心算法与运动学单元测试
npx tsx --test src/utils/audioDsp.test.ts src/utils/musicTheory.test.ts src/utils/characterKinematics.test.ts
```

---

## 相关文档

- [项目选题开题报告](docs/01-项目选题开题报告.md)
- [软件需求规格说明书与系统架构设计](docs/02-项目需求规格说明书.md)
- [用户使用手册](docs/03-用户使用手册.md)

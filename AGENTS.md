# Java OneShot 工程说明

## 目标与边界

Java OneShot 是内部使用的单 VS Code 扩展，扩展 ID 为 `local.java-oneshot`。它整合 Java 与 Spring Boot 语言支持、项目管理、Maven、Gradle、调试、测试、Spring Initializr、Spring Boot Dashboard 和配置界面；运行这些内置功能时，不安装或激活原来的 Java/Spring 扩展。

保留 JDT LS、Java Debug Server、JUnit/TestNG 运行器、JaCoCo、Gradle 服务、Spring Boot Language Server 和各 JDT LS 插件等原生组件。前端代码以 TypeScript 为主，不为了形式统一而重写已经稳定的原生组件。

当前自动化覆盖编译、清单、内部 API、原生文件和 VSIX 内容检查。没有 `code` 命令的环境不能完成 Extension Host 运行验收，不能用静态检查代替真实 Java/Spring 项目中的导入、运行、调试、测试、项目创建、配置文件补全、Dashboard 和 Actuator 实时数据验收。

## 目录结构

- `src/extension.ts`：唯一扩展入口，先激活语言服务，再并行激活其余服务，并统一按定义的反向顺序停用。所有服务共享真实的 `local.java-oneshot` 扩展身份。
- `src/serviceRegistry.ts`：准备服务记录、解析或拒绝就绪 Promise、维护 API 与生命周期状态。
- `modules/shared/services.js`：打入各 Webpack bundle 的轻量服务访问器；通过 `globalThis` 上的 `Symbol.for('java-oneshot.service-registry.v1')` 共享注册表。
- `modules/language`：Red Hat Java 语言支持与内置 JDT LS。
- `modules/project`：Java 项目资源管理器。
- `modules/maven`：Maven 项目、目标和 archetype。
- `modules/gradle`：Gradle 任务、BSP、构建服务和测试委托。
- `modules/debug`：Java 调试器与语言模型调试工具。
- `modules/test`：JUnit/TestNG 测试和测试运行器。
- `modules/help`：欢迎页、运行时、格式化和项目设置界面。
- `modules/spring`：Spring Boot Tools、Spring Boot LS、JDT LS 扩展和本地 `commons-vscode` 源码。
- `modules/spring-initializr`：Spring Initializr 项目创建与依赖添加。
- `modules/spring-dashboard`：Spring Boot Dashboard 及其 Java 原生扩展。
- `modules/spring-help`：Spring Boot Extension Pack 的 Walkthrough；仅贡献资源，没有运行入口。
- `native`：固定提交的原生组件源码与构建产物记录。
- `scripts`：清单合并、前端/原生构建和校验工具。

十个可执行模块保留各自的 `package-lock.json`、TypeScript 和 Webpack/esbuild 配置。不要直接用一个根 `node_modules` 假设替换模块锁文件。`spring-help` 没有可执行入口，也不需要安装 npm 依赖。

## 内部服务规则

内置能力使用服务名寻址，不再使用原扩展 ID 或模拟 VS Code `Extension` 对象：

| 服务 | 服务名 |
| --- | --- |
| Java 语言支持 | `language` |
| 项目管理 | `project` |
| Maven | `maven` |
| Gradle | `gradle` |
| 调试 | `debug` |
| 测试 | `test` |
| 配置与帮助 | `help` |
| Spring Boot Tools | `spring` |
| Spring Initializr | `spring-initializr` |
| Spring Boot Dashboard | `spring-dashboard` |

内置服务之间必须使用 `modules/shared/services.js` 的服务访问器，不得恢复为 `vscode.extensions.getExtension()`。服务句柄提供 `name`、`rootPath`、`manifest`、`ready`、`active` 和 `api`：等待激活使用 `await getService(name).ready`，读取可降级的同步状态使用 `active` 与 `api`，必须已经激活且导出 API 的依赖使用 `getRequiredServiceApi(name)`，模块资源根目录使用 `rootPath`。`LanguageServiceApi` 是语言服务在 `services.d.ts` 中声明的共享契约，语言服务的 `ExtensionAPI` 必须继承它，消费者通过 `import type` 使用，避免跨 bundle 引入运行时代码。

`prepareServices()` 在激活任何服务前创建全部记录，因此服务之间可以等待就绪 Promise。语言服务首先激活，其余九个独立服务随后并行启动；主入口在服务激活完成后解析对应 Promise，失败时拒绝 Promise，同时继续隔离其他服务的激活失败。Dashboard 最后定义，因此在反向停用时最先处理。

每个服务只覆盖 `ExtensionContext` 的资源路径与 `asAbsolutePath()`，`context.extension` 始终继承根扩展的真实身份。需要服务自身清单时通过服务句柄读取，不要再构造或查找原扩展。十个前端 bundle 是构建边界，不是十个逻辑 VS Code 扩展。

内部 `javaExtensions` 必须来自根清单中实际收集的 `modules/<name>/server/` 路径。`scripts/build-native.mjs` 按磁盘上的真实 JAR 维护该列表，它是唯一来源；各上游模块原始清单可能包含构建目录或旧版本文件名，合并器不得读取或重写这些路径。

所有内置模块的遥测均已禁用。`modules/shared/telemetryNoop.js` 是 `vscode-extension-telemetry-wrapper` 的无操作替代，debug/test/maven/gradle/project/help 的 Webpack 配置通过 `resolve.alias` 指向它；language 的 `telemetry.ts` 不启动 Red Hat 遥测。模块清单中不得出现 `aiKey`、`segmentWriteKey` 等遥测标识，`npm run test:internal` 会校验。

Copilot、IntelliJ、XML、References View 等可选第三方能力仍使用 VS Code 扩展 API，并保持可选；它们不是 Java OneShot 核心功能的安装前提。内置 Java、Maven、Gradle 和 Spring 模块之间的查找必须全部走内部 API。

所有内置模块共享根扩展的工作区存储。不要再通过 `.. / redhat.java` 等兄弟目录推导语言服务存储位置。缓存清理只能删除 JDT LS 自有的 `jdt_ws`、`index` 和旧语言服务版本目录，不能删除其他模块共用的存储根目录。无工作区时格式化设置默认文件统一为 `java-formatter.xml`。

## 清单维护

根 `package.json` 由 `scripts/merge-manifests.mjs` 合并，原生脚本随后根据真实收集结果重写 `contributes.javaExtensions`。

修改普通模块贡献后运行以下命令；真实收集的 `javaExtensions` 会原样保留，不需要重新执行原生收集：

```bash
node scripts/merge-manifests.mjs
npm run check:manifest
npm run validate:manifest
```

只有原生 JAR 增删或版本变化时才运行 `node scripts/build-native.mjs --only=` 刷新列表和哈希。CI 会通过 `npm run check:manifest` 拒绝未同步的根清单。

不要在根清单中添加 `extensionPack` 或 `extensionDependencies`。新增命令、配置或视图时同时检查资源路径、NLS、命令冲突和激活事件。

VS Code 会根据贡献声明自动生成对应的命令、语言、调试解析、语言模型工具和 Walkthrough 等激活事件。合并器只过滤能够精确匹配贡献声明的冗余事件，校验脚本会阻止它们重新出现；未贡献的内部命令、Webview 恢复、`workspaceContains`、普通 `onDebug` 等不能自动推导的事件仍需显式保留。

`native/versions.json` 固定上游源码提交和构建 JDK；`native/artifacts.json` 记录原生发行文件的 SHA-256。升级原生组件时必须一起更新版本记录并重新收集、校验，不要只替换 JAR。

## 安装依赖

需要 Node.js 20 或 22+，当前 CI 使用 Node.js 22。纯前端编译和 CI 不需要 JDK；完整原生及发行构建需要 JDK 25。原生脚本优先读取 `JAVA_HOME`，也支持 `.toolchain/jdk-25*`。

```bash
npm ci
for module in language debug test maven gradle project help spring spring-initializr spring-dashboard; do
  npm ci --prefix "modules/$module"
done
```

依赖缓存位于 `.cache/npm`，Maven 和 Gradle 缓存分别位于 `.cache/m2` 与 `.cache/gradle`。这些目录以及各模块 `node_modules` 不应提交。

## 常用命令

```bash
# 根入口、全部十个前端模块
npm run compile

# 只构建指定模块
node scripts/build-modules.mjs --only=language,debug,test

# 内部 API 与独立性回归测试
npm run test:internal

# 根工程 ESLint
npm run lint

# 清单、前端产物、原生文件及 SHA-256
npm run validate:manifest
npm run validate:build
npm run validate:native

# 完整原生重建，耗时且需要下载 Maven/Gradle 依赖
npm run build:native

# 不重新编译，仅收集清单和哈希；仍需可用 JDK 25
node scripts/build-native.mjs --only=

# 生成 VSIX
npm run package:vsix
```

`build-native.mjs` 支持的选择项为 `jdtls`、`jdtls-collect`、`debug`、`test`、`maven`、`project`、`gradle-proto`、`gradle-build-server`、`gradle-services`、`gradle-importer`、`spring`、`spring-dashboard`。

`spring` 构建 Spring Boot LS 和 JDT LS 扩展，使用 Spring Boot 4 的 `jarmode=tools` 将 LS 收集到 `modules/spring/language-server`：根目录保留唯一启动 JAR，依赖位于同级 `lib`，前端沿用 `-jar` 启动；使用 `scripts/RemoveJarSignatures.java` 移除解包依赖中的旧签名，并收集 5 个固定名称的插件到 `modules/spring/server`。`spring-dashboard` 将 Dashboard 原生组件收集为 `modules/spring-dashboard/lib/java-extension.jar`。完整构建仍使用 JDK 25，不要求额外安装 `zip`。Spring 的 Gradle wrapper 通过 `GRADLE_OPTS` 将 `publishToMavenLocal` 也定向到 `.cache/m2`，不得退回用户目录的默认 Maven 仓库。

## 修改与验收要求

1. 修改前先检查 `git status`，不要覆盖或提交用户未要求的改动，也不要修改工作区中的原始上游仓库。
2. 根入口或共享服务访问器改动后运行 `npm run test:internal` 和完整 `npm run compile`。
3. 模块改动至少构建对应模块；交付前执行完整编译、`npm run lint`、`npm run validate:build` 和 `git diff --check`。
4. 原生文件或清单变化后执行 `npm run validate:native`，并检查 VSIX 内 39 个 `javaExtensions` 路径全部存在，同时核对 Spring Boot LS 解包目录和 Dashboard JAR。
5. VSIX 不提交到 Git。不得把嵌套 `node_modules`、`commons-vscode` 源码、源码缓存或重复 JUnit core/runtime JAR 打入安装包。
6. 保持模块激活失败隔离和反向停用；避免在模块激活路径中引入无法解析的等待循环。
7. GitHub Actions 执行前端依赖安装、lint、内部 API 测试、完整编译和清单/构建校验。原生重建和 Extension Host 验收需要额外的显式环境，不要假装当前 CI 已覆盖它们。

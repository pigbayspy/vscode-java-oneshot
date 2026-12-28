# Java OneShot

Java OneShot 是一个内部使用的单扩展 Java/Spring Boot 开发工程，整合了 Java 与 Spring 语言支持、调试、测试、Maven、Gradle、项目管理、Spring Initializr、Spring Boot Dashboard 和配置界面。运行时不依赖原 Java 或 Spring 扩展。

## 工程结构

- `src/`：单扩展激活入口与服务生命周期管理。
- `modules/`：十个保留独立依赖锁文件和前端构建配置的可执行模块，以及仅贡献 Walkthrough 的 `spring-help`。
- `native/`：JDT LS、Java Debug Server、Gradle 构建服务、Spring Boot Language Server 和各 JDT LS 插件的固定版本源码。
- `scripts/`：清单合并、模块构建、原生构建与校验工具。

## 构建

```bash
npm ci
for module in language debug test maven gradle project help spring spring-initializr spring-dashboard; do
  npm ci --prefix "modules/$module"
done
npm run lint
npm run test:internal
npm run compile
npm run build:native
npm run validate:native
```

原生构建需要 JDK 25。构建脚本优先使用 `JAVA_HOME`，也支持工作区内的 `.toolchain/jdk-25*`；Maven 和 Gradle 缓存分别位于 `.cache/m2` 与 `.cache/gradle`。

只重建 Spring 原生组件：

```bash
node scripts/build-native.mjs --only=spring,spring-dashboard
```

## 当前阶段

Java 与 Spring 的源码快照、单扩展清单、服务层解耦和构建整合均在本分支完成。内置能力通过 `getService(name)` 获取语言服务、调试、测试、Maven、Gradle 和 Spring Tools API，不通过 VS Code 激活原扩展，也不再使用原扩展 ID 或模拟扩展对象。所有服务共享真实的 Java OneShot 扩展身份。

根清单包含 39 个 JDT LS 插件。GitHub Actions 提供前端编译、内部服务测试、清单和静态构建校验。真实 Java/Spring 项目的导入、运行、调试、测试、Initializr 项目创建、Spring 配置文件补全、Dashboard 和 Actuator 实时数据仍需在 VS Code Extension Host 中验收；详细工程和贡献说明见 `AGENTS.md`。

# Java OneShot

Java OneShot 是一个内部使用的单扩展 Java 开发工程，整合了语言支持、调试、测试、Maven、Gradle、项目管理和配置界面。

## 工程结构

- `src/`：单扩展激活入口与模块生命周期管理。
- `modules/`：七个保留独立依赖锁文件和 Webpack 配置的功能模块。
- `native/`：JDT LS、Java Debug Server、Gradle 构建服务及各 JDT LS 插件的固定版本源码。
- `scripts/`：清单合并、模块构建、原生构建与校验工具。

## 构建

```bash
npm install
npm run lint
npm run compile
npm run build:native
npm run validate:native
```

原生构建需要 JDK 25。构建脚本优先使用 `JAVA_HOME`，也支持工作区内的 `.toolchain/jdk-25*`；Maven 和 Gradle 缓存分别位于 `.cache/m2` 与 `.cache/gradle`。

## 当前阶段

第一阶段完成源码快照、模块化工程、单扩展清单和构建整合。原有模块之间通过扩展 ID 获取 API 的调用尚需替换为内部服务，因此不能将当前构建产物视为已经完成运行时解耦或全功能验收的版本。

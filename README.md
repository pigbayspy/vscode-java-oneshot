# Java OneShot

Java OneShot 是一个内部使用的单扩展 Java 开发工程，整合了语言支持、调试、测试、Maven、Gradle、项目管理和配置界面。

## 工程结构

- `src/`：单扩展激活入口与模块生命周期管理。
- `modules/`：七个保留独立依赖锁文件和 Webpack 配置的功能模块。
- `native/`：JDT LS、Java Debug Server、Gradle 构建服务及各 JDT LS 插件的固定版本源码。
- `scripts/`：清单合并、模块构建、原生构建与校验工具。

## 构建

```bash
npm ci
for module in language debug test maven gradle project help; do
  npm ci --prefix "modules/$module"
done
npm run lint
npm run test:internal
npm run compile
npm run build:native
npm run validate:native
```

原生构建需要 JDK 25。构建脚本优先使用 `JAVA_HOME`，也支持工作区内的 `.toolchain/jdk-25*`；Maven 和 Gradle 缓存分别位于 `.cache/m2` 与 `.cache/gradle`。

## 当前阶段

第一阶段的源码快照、模块化工程、单扩展清单和构建整合，以及第二阶段的内部模块 API 解耦均已完成。内置模块不再通过 VS Code 查找原 Java 扩展，而是通过进程内注册表获取语言服务、调试、测试和构建工具 API。

GitHub Actions 提供前端编译、内部 API、清单和静态构建校验。真实 Java 项目的导入、运行、调试及测试仍需在 VS Code Extension Host 中验收；详细工程和贡献说明见 `AGENTS.md`。

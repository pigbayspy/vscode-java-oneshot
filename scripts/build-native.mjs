import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const native = path.join(root, 'native');
const mavenRepo = path.join(root, '.cache', 'm2');
const gradleHome = path.join(root, '.cache', 'gradle');
const jdtRepository = path.join(native, 'jdtls', 'org.eclipse.jdt.ls.product', 'target', 'repository');
const isWindows = process.platform === 'win32';
const onlyArg = process.argv.find((arg) => arg.startsWith('--only='));
const selected = onlyArg
  ? onlyArg.slice('--only='.length).split(',').filter(Boolean)
  : ['jdtls', 'debug', 'test', 'maven', 'project', 'gradle-proto', 'gradle-build-server', 'gradle-services', 'gradle-importer', 'spring', 'spring-dashboard'];
const selectedSet = new Set(selected);

const localJdk = readdirSync(path.join(root, '.toolchain'), { withFileTypes: true })
  .find((entry) => entry.isDirectory() && entry.name.startsWith('jdk-25'));
const javaHome = process.env.JAVA_HOME ?? (localJdk && path.join(root, '.toolchain', localJdk.name));
if (!javaHome || !existsSync(path.join(javaHome, 'bin', isWindows ? 'java.exe' : 'java'))) {
  throw new Error('JDK 25 was not found. Set JAVA_HOME or install .toolchain/jdk-25*.');
}
const env = {
  ...process.env,
  JAVA_HOME: javaHome,
  PATH: `${path.join(javaHome, 'bin')}${path.delimiter}${process.env.PATH ?? ''}`,
  GRADLE_USER_HOME: gradleHome,
  GRADLE_OPTS: `${process.env.GRADLE_OPTS ?? ''} -Dmaven.repo.local="${mavenRepo}"`,
  MAVEN_USER_HOME: mavenRepo,
  MAVEN_OPTS: `${process.env.MAVEN_OPTS ?? ''} -Dfile.encoding=UTF-8 -Dstdout.encoding=UTF-8 -Dstderr.encoding=UTF-8 -Djdk.xml.maxGeneralEntitySizeLimit=0 -Djdk.xml.totalEntitySizeLimit=0 -DentityExpansionLimit=0`,
};

function run(command, args, cwd) {
  console.log(`\n> ${command} ${args.join(' ')} [${path.relative(root, cwd)}]`);
  const result = spawnSync(command, args, {
    cwd,
    env,
    stdio: 'inherit',
    shell: isWindows,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} exited with ${result.status ?? 1}`);
}

function maven(project, goals = ['clean', 'package']) {
  if (!project.endsWith('jdtls') && project !== 'spring-dashboard' && !existsSync(jdtRepository)) {
    throw new Error('Build jdtls first: the local p2 repository is missing.');
  }
  const cwd = path.join(native, project);
  const targets = [];
  const pending = [cwd];
  while (pending.length > 0) {
    const directory = pending.pop();
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (!['target', 'build', 'node_modules', '.git'].includes(entry.name)) pending.push(file);
      } else if (entry.name.endsWith('.target')) {
        const content = readFileSync(file, 'utf8');
        if (content.includes('${jdtls.repository}')) targets.push({ file, content });
      }
    }
  }
  try {
    for (const target of targets) {
      writeFileSync(target.file, target.content.replaceAll('${jdtls.repository}', pathToFileURL(jdtRepository).href));
    }
    run(isWindows ? 'mvnw.cmd' : './mvnw', [
      '-B', '-ntp', ...goals,
      '-DskipTests',
      '-Declipse.p2.mirrors=false',
      '-Daether.connector.http.retryHandler.count=5',
      '-Daether.connector.http.retryHandler.interval=2000',
      '-Daether.connector.http.retryHandler.intervalMax=15000',
      '-Dmaven.wagon.http.retryHandler.count=5',
      `-Dmaven.repo.local=${mavenRepo}`,
    ], cwd);
  } finally {
    for (const target of targets) writeFileSync(target.file, target.content);
  }
}

function gradle(project, args) {
  const cwd = path.join(native, project);
  run(isWindows ? 'gradlew.bat' : './gradlew', ['--no-daemon', ...args], cwd);
}

function ensure(directory) {
  mkdirSync(directory, { recursive: true });
  return directory;
}

function copyMatching(source, destination, predicate = () => true) {
  if (!existsSync(source)) throw new Error(`Missing build output: ${source}`);
  ensure(destination);
  const files = readdirSync(source, { withFileTypes: true })
    .filter((entry) => entry.isFile() && predicate(entry.name));
  if (files.length === 0) throw new Error(`No matching build outputs in ${source}`);
  for (const file of files) copyFileSync(path.join(source, file.name), path.join(destination, file.name));
  return files.map((file) => path.join(destination, file.name));
}

function server(moduleName) {
  return ensure(path.join(root, 'modules', moduleName, 'server'));
}

function walkFiles(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    return entry.isDirectory() ? walkFiles(file) : [file];
  });
}

function copySingleJar(sourceDirectory, destination, fixedName) {
  const jars = readdirSync(sourceDirectory)
    .filter((file) => file.endsWith('.jar') && !file.endsWith('-sources.jar'));
  if (jars.length !== 1) {
    throw new Error(`Expected one JAR in ${sourceDirectory}, found ${jars.length}: ${jars.join(', ')}`);
  }
  const output = path.join(destination, fixedName);
  copyFileSync(path.join(sourceDirectory, jars[0]), output);
  return output;
}

function extractJdtls() {
  const distro = path.join(native, 'jdtls', 'org.eclipse.jdt.ls.product', 'distro');
  const archives = readdirSync(distro).filter((file) => file.endsWith('.tar.gz'));
  if (archives.length !== 1) throw new Error(`Expected one JDT LS distribution, found ${archives.length}`);
  const archive = path.join(distro, archives[0]);
  const destination = server('language');
  run('tar', [
    '--force-local', '-xzf', path.relative(root, archive).replaceAll('\\', '/'),
    '-C', path.relative(root, destination).replaceAll('\\', '/'),
  ], root);
  return path.join(distro, archives[0]);
}

function collectTestPlugin() {
  const base = path.join(native, 'test-plugin');
  const output = server('test');
  copyMatching(path.join(base, 'com.microsoft.java.test.plugin', 'target'), output,
    (file) => /^com\.microsoft\.java\.test\.plugin-.*\.jar$/.test(file) && !file.endsWith('-sources.jar'));
  const runnerDirectory = path.join(base, 'com.microsoft.java.test.runner', 'target');
  const runners = existsSync(runnerDirectory)
    ? readdirSync(runnerDirectory).filter((file) => file.endsWith('jar-with-dependencies.jar'))
    : [];
  if (runners.length !== 1) throw new Error(`Expected one test runner, found ${runners.length}`);
  const fixedRunner = path.join(output, 'com.microsoft.java.test.runner-jar-with-dependencies.jar');
  copyFileSync(path.join(runnerDirectory, runners[0]), fixedRunner);
  const prefixes = [
    'org.eclipse.jdt.junit4.runtime', 'org.eclipse.jdt.junit5.runtime', 'org.eclipse.jdt.junit6.runtime',
    'junit-', 'org.opentest4j_', 'org.apiguardian.api_', 'org.jacoco.core_', 'org.objectweb.asm',
  ];
  copyMatching(path.join(base, 'com.microsoft.java.test.plugin.site', 'target', 'repository', 'plugins'), output,
    (file) => prefixes.some((prefix) => file.startsWith(prefix))
      && !file.includes('.source_') && !file.endsWith('-sources.jar'));
  run(isWindows ? 'mvnw.cmd' : './mvnw', [
    '-B', '-N', '-ntp', 'org.apache.maven.plugins:maven-dependency-plugin:3.6.1:copy',
    '-Daether.connector.http.retryHandler.count=5',
    '-Dmaven.wagon.http.retryHandler.count=5',
    '-Dartifact=org.jacoco:org.jacoco.agent:0.8.15:jar:runtime',
    `-DoutputDirectory=${output}`,
    '-Dmdep.stripVersion=true',
    `-Dmaven.repo.local=${mavenRepo}`,
  ], base);
  const downloadedAgent = ['org.jacoco.agent-runtime.jar', 'org.jacoco.agent.jar']
    .map((file) => path.join(output, file))
    .find((file) => existsSync(file));
  if (!downloadedAgent) throw new Error('The JaCoCo runtime agent was not downloaded.');
  renameSync(downloadedAgent, path.join(output, 'jacocoagent.jar'));
  return fixedRunner;
}

function collectSpring() {
  const base = path.join(native, 'spring');
  const target = path.join(base, 'spring-boot-language-server', 'target');
  const executableJars = readdirSync(target).filter((file) => file.endsWith('-exec.jar'));
  if (executableJars.length !== 1) {
    throw new Error(`Expected one Spring Boot LS executable JAR, found ${executableJars.length}`);
  }
  const languageServer = path.join(root, 'modules', 'spring', 'language-server');
  rmSync(languageServer, { recursive: true, force: true });
  ensure(languageServer);
  run(path.join(javaHome, 'bin', isWindows ? 'java.exe' : 'java'), [
    '-Djarmode=tools',
    '-jar', path.join(target, executableJars[0]),
    'extract', '--destination', languageServer,
  ], target);
  run(path.join(javaHome, 'bin', isWindows ? 'java.exe' : 'java'), [
    path.join(root, 'scripts', 'RemoveJarSignatures.java'), languageServer,
  ], root);

  const output = server('spring');
  rmSync(output, { recursive: true, force: true });
  ensure(output);
  const jdt = path.join(base, 'jdt-ls-extension');
  copySingleJar(path.join(jdt, 'org.springframework.tooling.jdt.ls.commons', 'target'), output, 'jdt-ls-commons.jar');
  copySingleJar(path.join(jdt, 'org.springframework.tooling.jdt.ls.extension', 'target'), output, 'jdt-ls-extension.jar');
  copySingleJar(path.join(jdt, 'org.springframework.tooling.gradle', 'target'), output, 'sts-gradle-tooling.jar');
  const dependencies = path.join(jdt, 'org.springframework.tooling.jdt.ls.commons', 'target', 'dependencies');
  for (const file of ['io.projectreactor.reactor-core.jar', 'org.reactivestreams.reactive-streams.jar']) {
    const source = path.join(dependencies, file);
    if (!existsSync(source)) throw new Error(`Missing Spring JDT LS dependency: ${source}`);
    copyFileSync(source, path.join(output, file));
  }
  return walkFiles(languageServer);
}

function updateManifest() {
  const manifestPath = path.join(root, 'package.json');
  const currentManifestText = readFileSync(manifestPath, 'utf8');
  const manifest = JSON.parse(currentManifestText);
  const plugins = [];
  const moduleNames = ['debug', 'test', 'maven', 'gradle', 'project', 'spring'];
  if (!moduleNames.every((moduleName) => existsSync(path.join(root, 'modules', moduleName, 'server')))) {
    console.log('Skipped javaExtensions update until every native module server exists.');
    return;
  }
  for (const moduleName of moduleNames) {
    const directory = path.join(root, 'modules', moduleName, 'server');
    const jars = readdirSync(directory).filter((file) =>
      file.endsWith('.jar')
      && !file.endsWith('-sources.jar')
      && !file.includes('.source_')
      && !/^org\.eclipse\.jdt\.junit(?:\.core|\.runtime)_/.test(file)
      && !file.endsWith('jar-with-dependencies.jar')
      && file !== 'jacocoagent.jar',
    ).sort();
    plugins.push(...jars.map((file) => `modules/${moduleName}/server/${file}`));
  }
  manifest.contributes.javaExtensions = plugins;
  const newline = currentManifestText.includes('\r\n') ? '\r\n' : '\n';
  const output = `${JSON.stringify(manifest, null, 2).replaceAll('\n', newline)}${newline}`;
  if (currentManifestText !== output) writeFileSync(manifestPath, output);
}

function writeArtifactManifest(extraFiles) {
  const manifestPath = path.join(root, 'package.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const artifactManifestPath = path.join(native, 'artifacts.json');
  const previous = existsSync(artifactManifestPath)
    ? JSON.parse(readFileSync(artifactManifestPath, 'utf8')).artifacts ?? {}
    : {};
  const files = [
    ...Object.keys(previous).map((file) => path.join(root, file)),
    ...extraFiles,
    ...manifest.contributes.javaExtensions.map((file) => path.join(root, file)),
    path.join(root, 'modules', 'test', 'server', 'com.microsoft.java.test.runner-jar-with-dependencies.jar'),
    path.join(root, 'modules', 'test', 'server', 'jacocoagent.jar'),
    ...walkFiles(path.join(root, 'modules', 'spring', 'language-server')),
    path.join(root, 'modules', 'spring-dashboard', 'lib', 'java-extension.jar'),
  ].filter((file, index, all) => existsSync(file) && all.indexOf(file) === index);
  const artifacts = Object.fromEntries(files.sort().map((file) => [
    path.relative(root, file).replaceAll('\\', '/'),
    createHash('sha256').update(readFileSync(file)).digest('hex'),
  ]));
  writeFileSync(artifactManifestPath, `${JSON.stringify({ schemaVersion: 1, artifacts }, null, 2)}\n`);
}

const extraFiles = [];
if (selectedSet.has('jdtls')) {
  maven('jdtls', ['-Pserver-distro', 'clean', 'package', '-DgenerateSourceRef=false', '-Declipse.jdt.ls.skipGradleChecksums']);
}
if (selectedSet.has('jdtls') || selectedSet.has('jdtls-collect')) {
  extraFiles.push(extractJdtls());
}
if (selectedSet.has('debug')) {
  maven('java-debug');
  copyMatching(path.join(native, 'java-debug', 'com.microsoft.java.debug.plugin', 'target'), server('debug'),
    (file) => /^com\.microsoft\.java\.debug\.plugin-.*\.jar$/.test(file) && !file.endsWith('-sources.jar'));
}
if (selectedSet.has('test')) {
  maven('test-plugin');
  extraFiles.push(collectTestPlugin());
}
if (selectedSet.has('maven')) {
  maven('maven-plugin');
  copyMatching(path.join(native, 'maven-plugin', 'com.microsoft.java.maven.plugin', 'target'), server('maven'),
    (file) => /^com\.microsoft\.java\.maven\.plugin-.*\.jar$/.test(file) && !file.endsWith('-sources.jar'));
}
if (selectedSet.has('project')) {
  maven('project-plugin');
  copyMatching(path.join(native, 'project-plugin', 'com.microsoft.jdtls.ext.core', 'target'), server('project'),
    (file) => /^com\.microsoft\.jdtls\.ext\.core-.*\.jar$/.test(file) && !file.endsWith('-sources.jar'));
}
if (selectedSet.has('gradle-build-server')) {
  gradle('gradle-build-server', ['build', '-x', 'test']);
  const libs = path.join(native, 'gradle-build-server', 'server', 'build', 'libs');
  const gradleServerLibs = ensure(path.join(native, 'gradle', 'gradle-server', 'build', 'libs'));
  cpSync(path.join(libs, 'runtime'), path.join(gradleServerLibs, 'runtime'), { recursive: true });
  copyFileSync(path.join(libs, 'server.jar'), path.join(gradleServerLibs, 'server.jar'));
  cpSync(path.join(libs, 'plugins'), path.join(server('gradle'), 'plugins'), { recursive: true });
}
if (selectedSet.has('gradle-proto')) {
  gradle('gradle', [
    ':extension:generateProto',
    '-x', ':extension:copyDocs',
    '-x', ':extension:copyProtoJs',
    '-x', ':extension:copyProtoTs',
    '-x', 'spotlessCheck',
  ]);
  const generated = path.join(root, 'modules', 'gradle', 'build', 'generated', 'sources', 'proto', 'main');
  const destination = ensure(path.join(root, 'modules', 'gradle', 'src', 'proto'));
  cpSync(path.join(generated, 'js'), destination, { recursive: true });
  cpSync(path.join(generated, 'ts'), destination, { recursive: true });
  for (const file of ['gradle_pb.js', 'gradle_pb.d.ts']) {
    const output = path.join(destination, file);
    writeFileSync(output, `${readFileSync(output, 'utf8').trimEnd()}\n`);
  }
}
if (selectedSet.has('gradle-services')) {
  gradle('gradle', [':gradle-server:assemble', ':gradle-language-server:build', '-x', 'test', '-x', 'spotlessCheck']);
  cpSync(path.join(native, 'gradle', 'extension', 'lib'), path.join(root, 'modules', 'gradle', 'lib'), { recursive: true });
  extraFiles.push(path.join(root, 'modules', 'gradle', 'lib', 'gradle-server.jar'));
}
if (selectedSet.has('gradle-importer')) {
  maven(path.join('gradle', 'extension', 'jdtls.ext'));
  copyMatching(path.join(native, 'gradle', 'extension', 'jdtls.ext', 'com.microsoft.gradle.bs.importer', 'target'), server('gradle'),
    (file) => /^com\.microsoft\.gradle\.bs\.importer-.*\.jar$/.test(file) && !file.endsWith('-sources.jar'));
}
if (selectedSet.has('spring')) {
  maven('spring', [
    '-pl', 'spring-boot-language-server,sts-gradle-model-plugin,:org.springframework.tooling.gradle,:org.springframework.tooling.jdt.ls.extension,:org.springframework.tooling.jdt.ls.commons',
    '-am', 'clean', 'install',
  ]);
  extraFiles.push(...collectSpring());
}
if (selectedSet.has('spring-dashboard')) {
  maven('spring-dashboard');
  const target = path.join(native, 'spring-dashboard', 'target');
  const jars = readdirSync(target).filter((file) => file.endsWith('.jar'));
  if (jars.length !== 1) throw new Error(`Expected one Dashboard JAR, found ${jars.length}`);
  const output = path.join(root, 'modules', 'spring-dashboard', 'lib', 'java-extension.jar');
  ensure(path.dirname(output));
  copyFileSync(path.join(target, jars[0]), output);
  extraFiles.push(output);
}
updateManifest();
writeArtifactManifest(extraFiles);
console.log('Native outputs collected.');

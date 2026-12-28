import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.Locale;
import java.util.stream.Stream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;

/** Removes invalid nested-JAR signatures after extracting the Spring Boot fat JAR. */
public class RemoveJarSignatures {
    public static void main(String[] args) throws IOException {
        if (args.length != 1) {
            throw new IllegalArgumentException("Usage: RemoveJarSignatures <extracted-language-server-directory>");
        }
        try (Stream<Path> paths = Files.walk(Path.of(args[0]))) {
            for (Path jar : paths.filter(path -> path.getFileName().toString().endsWith(".jar")).toList()) {
                removeSignatures(jar);
            }
        }
    }

    private static void removeSignatures(Path jar) throws IOException {
        Path temporary = jar.resolveSibling(jar.getFileName() + ".unsigned");
        boolean changed = false;
        try (InputStream input = Files.newInputStream(jar);
                ZipInputStream zipInput = new ZipInputStream(input);
                OutputStream output = Files.newOutputStream(temporary);
                ZipOutputStream zipOutput = new ZipOutputStream(output)) {
            ZipEntry entry;
            while ((entry = zipInput.getNextEntry()) != null) {
                if (isSignature(entry.getName())) {
                    changed = true;
                    continue;
                }
                zipOutput.putNextEntry(new ZipEntry(entry));
                zipInput.transferTo(zipOutput);
                zipOutput.closeEntry();
            }
        }
        if (changed) {
            Files.move(temporary, jar, StandardCopyOption.REPLACE_EXISTING);
        } else {
            Files.delete(temporary);
        }
    }

    private static boolean isSignature(String name) {
        String upper = name.toUpperCase(Locale.ROOT);
        if (!upper.startsWith("META-INF/")) {
            return false;
        }
        return upper.endsWith(".SF") || upper.endsWith(".RSA")
                || upper.endsWith(".DSA") || upper.endsWith(".EC");
    }
}

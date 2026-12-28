import { getService } from '../../shared/services';

/** Waits for the language foundation required by Spring Boot Tools. */
export async function javaToolingReady(): Promise<void> {
    await getService('language').ready;
}

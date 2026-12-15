import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
    asStorageError,
    classifySupabaseDeleteError,
    isStorageConflict,
    StorageConflictError,
    OBJECT_LIFECYCLE_TIMEOUT_MS,
    type ObjectStorage,
} from './object-storage';

/**
 * Adaptador de Supabase Storage. El cliente se crea en la primera operación,
 * no al importar el módulo ni al validar el entorno.
 */
export class SupabaseStorageProvider implements ObjectStorage {
    private client: SupabaseClient | null = null;
    private lifecycleClient: SupabaseClient | null = null;

    constructor(
        private readonly url: string,
        private readonly serviceKey: string,
        private readonly bucket: string,
    ) {}

    private bucketApi() {
        if (!this.client) {
            this.client = createClient(this.url, this.serviceKey);
        }
        return this.client.storage.from(this.bucket);
    }

    async putObject(path: string, body: Buffer, contentType: string): Promise<void> {
        const { error } = await this.bucketApi().upload(path, body, {
            contentType,
            upsert: false,
        });
        if (!error) return;
        if (isStorageConflict(error)) throw new StorageConflictError();
        throw asStorageError(error, 'Error uploading file');
    }

    async getSignedReadUrl(path: string, expiresInSeconds: number): Promise<string> {
        const { data, error } = await this.bucketApi().createSignedUrl(path, expiresInSeconds, { download: false });
        if (error || !data?.signedUrl) {
            throw asStorageError(error, 'Error generating signed URL');
        }
        return data.signedUrl;
    }

    private lifecycleBucket() {
        this.lifecycleClient ??= createClient(this.url, this.serviceKey, {
            global: {
                fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(OBJECT_LIFECYCLE_TIMEOUT_MS) }),
            },
        });
        return this.lifecycleClient.storage.from(this.bucket);
    }

    async hasObject(path: string): Promise<boolean> {
        try {
            const { data, error } = await this.lifecycleBucket().info(path);
            if (error) throw error;
            if (!data) throw new Error('Empty object metadata response');
            return true;
        } catch (error) {
            if (classifySupabaseDeleteError(error) === 'missing-object') return false;
            throw asStorageError(error, 'Error checking object');
        }
    }

    async deleteObject(path: string): Promise<void> {
        try {
            const { error } = await this.lifecycleBucket().remove([path]);
            if (error) throw error;
        } catch (error) {
            if (classifySupabaseDeleteError(error) === 'missing-object') return;
            throw asStorageError(error, 'Error deleting object');
        }
    }
}

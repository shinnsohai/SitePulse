import "server-only";
import { removePhotos } from "@/lib/attendance";
import { CERTIFICATE_BUCKET, createServiceClient, FACE_BUCKET, LEAVE_BUCKET, PPE_BUCKET, SIGNATURE_BUCKET } from "@/lib/supabase/service";

const PAGE = 1000;

/** Deletes every photo and file of a worker who was just deleted. Each bucket has a folder with their ID. */
export async function removeWorkerFiles(workerId: string) {
  await Promise.all(
    [FACE_BUCKET, PPE_BUCKET, CERTIFICATE_BUCKET, SIGNATURE_BUCKET, LEAVE_BUCKET].map(async (bucket) => {
      const paths: string[] = [];
      for (;;) {
        const { data, error } = await createServiceClient().storage.from(bucket).list(workerId, { limit: PAGE, offset: paths.length });
        if (error) return console.error(`Could not list the files of deleted worker ${workerId} in ${bucket}`, error);
        paths.push(...data.map((file) => `${workerId}/${file.name}`));
        if (data.length < PAGE) break;
      }
      for (let i = 0; i < paths.length; i += PAGE) await removePhotos(paths.slice(i, i + PAGE), bucket);
    }),
  );
}

/* eslint-disable no-console -- CLI script; console output is intentional. */
/**
 * Copy each applicant's sign-in email onto their applicant_data record.
 *
 * The admin list, search and CSV export read a top-level `email` on each record. This
 * portal only started writing it on save/submit partway through the 2027 season, so
 * records created before that have no email. This fills it in from the NextAuth `users`
 * collection, matching applicant_data.userId to users._id.
 *
 * Only records with no email are touched; records that already have one (including
 * older seasons' records) are left alone, so re-running is safe.
 *
 * Usage (from apps/app-portal):
 *   yarn backfill-applicant-emails           # dry run, prints counts
 *   yarn backfill-applicant-emails --apply   # writes
 *
 * Like the other scripts, this targets applicant_data_test unless NODE_ENV=production.
 */
import { ObjectId } from "mongodb";

import { getDb, resolveCollectionName } from "@/lib/db";

const APPLICANT_COLLECTION = resolveCollectionName("applicant_data");
// NextAuth's MongoDB adapter always uses the unsuffixed `users` collection.
const USERS_COLLECTION = "users";

const missingEmail = {
  $or: [{ email: { $exists: false } }, { email: null }, { email: "" }],
};

async function main() {
  const apply = process.argv.slice(2).includes("--apply");
  const db = await getDb();
  const applicants = db.collection(APPLICANT_COLLECTION);
  const users = db.collection(USERS_COLLECTION);

  const docs = await applicants
    .find(missingEmail, { projection: { _id: 1, userId: 1 } })
    .toArray();
  console.log(`${APPLICANT_COLLECTION}: ${docs.length} records with no email`);

  const userIds = docs
    .map((d) => d.userId)
    .filter(
      (id): id is string => typeof id === "string" && ObjectId.isValid(id),
    );
  const userDocs = await users
    .find(
      { _id: { $in: userIds.map((id) => new ObjectId(id)) } },
      { projection: { email: 1 } },
    )
    .toArray();
  const emailByUserId = new Map(
    userDocs
      .filter((u) => typeof u.email === "string" && u.email.length > 0)
      .map((u) => [u._id.toHexString(), u.email as string]),
  );

  const updates = docs.flatMap((d) => {
    const email =
      typeof d.userId === "string" ? emailByUserId.get(d.userId) : undefined;
    return email
      ? [
          {
            updateOne: {
              filter: { _id: d._id, ...missingEmail },
              update: { $set: { email } },
            },
          },
        ]
      : [];
  });
  const unmatched = docs.length - updates.length;
  console.log(`  ${updates.length} can be filled from ${USERS_COLLECTION}`);
  if (unmatched > 0) {
    console.log(`  ${unmatched} have no matching user with an email; skipped`);
  }

  if (!apply) {
    console.log("Dry run; pass --apply to write.");
    process.exit(0);
  }
  if (updates.length > 0) {
    const result = await applicants.bulkWrite(updates, { ordered: false });
    console.log(`Updated ${result.modifiedCount} records.`);
  }
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

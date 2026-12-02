import { seedDatabase } from "../src/lib/seed-data";

seedDatabase()
  .then(() => {
    console.log("Seed concluído");
    process.exit(0);
  })
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });

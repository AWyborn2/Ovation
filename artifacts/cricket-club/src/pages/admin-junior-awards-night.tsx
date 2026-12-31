import AdminAwardsNight from "@/pages/admin-awards-night";
import { DeckKindProvider } from "@/components/awards-night/deck-source";

/**
 * The junior awards night builder (awards night plan, Phase 7d): the same
 * builder, preview, presenter and downloads as the senior night, fed only by
 * the junior awards endpoints. Junior and senior slide shows never mix.
 */
export default function AdminJuniorAwardsNight() {
  return (
    <DeckKindProvider value="junior">
      <AdminAwardsNight />
    </DeckKindProvider>
  );
}

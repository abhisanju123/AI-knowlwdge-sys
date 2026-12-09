import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import type { Team } from '@/features/admin/types';

interface TeamCheckboxesProps {
  /** Teams a document can be shared with (your own team always has access). */
  teams: Team[];
  selected: string[];
  onChange: (selected: string[]) => void;
  disabled?: boolean;
}

export function TeamCheckboxes({ teams, selected, onChange, disabled }: TeamCheckboxesProps) {
  if (teams.length === 0) {
    return <p className="text-muted-foreground text-xs">There are no other teams to share with.</p>;
  }
  return (
    <fieldset className="space-y-2" disabled={disabled}>
      <legend className="text-sm font-medium">Also share with</legend>
      {teams.map((team) => {
        const id = `share-${team.slug}`;
        return (
          <div key={team.id} className="flex items-center gap-2">
            <Checkbox
              id={id}
              checked={selected.includes(team.slug)}
              onChange={(event) =>
                onChange(
                  event.target.checked
                    ? [...selected, team.slug]
                    : selected.filter((slug) => slug !== team.slug),
                )
              }
            />
            <Label htmlFor={id} className="font-normal">
              {team.name} <span className="text-muted-foreground">({team.slug})</span>
            </Label>
          </div>
        );
      })}
    </fieldset>
  );
}

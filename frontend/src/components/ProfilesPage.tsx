import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Info, Pencil, SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import { priorityKeys, type OptimizationProfile, type Priorities } from "../api/types";
import { keys, updateProfile } from "../api/workspace";
import { priorityLabels, profileIcons } from "./profilePresentation";
import { Badge, Button, Dialog } from "./ui/primitives";

function ProfileCard({
  profile,
  onSave,
}: {
  profile: OptimizationProfile;
  onSave: (profile: OptimizationProfile) => void;
}) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Priorities | null>(null);
  const Icon = profileIcons[profile.id];
  const titleId = `optimization-profile-${profile.id}`;
  const changed = draft && priorityKeys.some((key) => draft[key] !== profile.priorities[key]);
  const save = useMutation({
    mutationFn: (weights: Priorities) => updateProfile(profile.id, weights),
    onSuccess: (updated) => {
      queryClient.setQueryData<OptimizationProfile[]>(keys.profiles, (profiles) =>
        profiles?.map((item) => (item.id === updated.id ? updated : item)),
      );
      setDraft(null);
      onSave(updated);
    },
  });

  return (
    <article className="card profile-card" data-profile={profile.id} aria-labelledby={titleId}>
      <header className="profile-card-head">
        <span className="profile-card-icon" aria-hidden="true">
          <Icon size={19} />
        </span>
        <h3 id={titleId}>{profile.name}</h3>
        <Dialog
          open={draft !== null}
          onOpenChange={(open) => {
            if (save.isPending) return;
            save.reset();
            setDraft(open ? { ...profile.priorities } : null);
          }}
          title={`Edit ${profile.name}`}
          description="Set each weight independently. A higher number gives that priority more influence."
          trigger={
            <Button type="button" variant="outline" size="sm" aria-label={`Edit ${profile.name}`}>
              <Pencil size={13} aria-hidden="true" />
              Edit
            </Button>
          }
        >
          {draft && (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                if (changed && !save.isPending) save.mutate(draft);
              }}
            >
              <fieldset className="profile-editor-weights" disabled={save.isPending}>
                <legend className="sr-only">Priority weights, 0 to 100</legend>
                {priorityKeys.map((key) => (
                  <label key={key} className="profile-editor-slider">
                    <span className="flex items-baseline justify-between gap-2">
                      {priorityLabels[key]}
                      <span className="profile-editor-value" aria-hidden="true">
                        {draft[key]}
                      </span>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={draft[key]}
                      onChange={(event) =>
                        setDraft({ ...draft, [key]: event.target.valueAsNumber })
                      }
                    />
                  </label>
                ))}
              </fieldset>
              {save.isError && (
                <p className="form-error" role="alert">
                  {save.error.message}
                </p>
              )}
              <div className="dialog-actions">
                <Button
                  type="button"
                  variant="outline"
                  disabled={save.isPending}
                  onClick={() => setDraft(null)}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={!changed || save.isPending}>
                  {save.isPending ? "Saving…" : "Save changes"}
                </Button>
              </div>
            </form>
          )}
        </Dialog>
      </header>
      <p className="profile-card-description">{profile.description}</p>
      <div className="profile-card-chart">
        <p>Priority weights</p>
        <dl>
          {priorityKeys.map((key) => {
            const weight = profile.priorities[key];
            return (
              <div className="profile-chart-row" key={key}>
                <dt>{priorityLabels[key]}</dt>
                <dd>
                  <span className="profile-chart-track" aria-hidden="true">
                    <span style={{ width: `${weight}%` }} data-high={weight >= 80} />
                  </span>
                  <span>{weight}</span>
                </dd>
              </div>
            );
          })}
        </dl>
      </div>
    </article>
  );
}

export function ProfilesPage({
  profiles,
  loading,
  failed,
  onRetry,
  onSave,
}: {
  profiles: OptimizationProfile[];
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  onSave: (profile: OptimizationProfile) => void;
}) {
  return (
    <div className="page">
      <header className="page-heading">
        <div>
          <h1>Profiles</h1>
          <p>Manage reusable priority weights for route optimization.</p>
        </div>
      </header>
      <section className="profiles-section" aria-labelledby="profiles-title">
        <header className="profiles-section-head">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="profiles-title">Optimization presets</h2>
            {!loading && !failed && <Badge>{profiles.length} profiles</Badge>}
          </div>
          <span className="inline-flex items-center gap-1.5">
            <SlidersHorizontal size={14} aria-hidden="true" />
            0–100 weight scale
          </span>
        </header>
        {loading ? (
          <p className="card empty-state" role="status">
            Loading optimization profiles…
          </p>
        ) : failed ? (
          <div className="card empty-state">
            <p role="alert">Could not load optimization profiles.</p>
            <Button type="button" variant="outline" className="mt-3" onClick={onRetry}>
              Try again
            </Button>
          </div>
        ) : (
          <div className="profiles-grid">
            {profiles.map((profile) => (
              <ProfileCard key={profile.id} profile={profile} onSave={onSave} />
            ))}
          </div>
        )}
      </section>
      <p className="profiles-tip">
        <Info size={15} aria-hidden="true" />
        <span>
          Choose <strong>Apply profile</strong> under Optimization priorities in a plan to use its
          weights for the next run.
        </span>
      </p>
    </div>
  );
}

<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import {
		DAILY_UPDATE_TIME_STEP_SECONDS,
		DEFAULT_DAILY_UPDATE_TIME,
		DEFAULT_DAILY_UPDATE_TIMEZONE,
		groupTimeZones,
		isValidIanaTimeZone,
		resolveBrowserTimeZone,
		roundDailyUpdateTime,
		toTimeInputValue
	} from '@redports/core';

	let {
		time = DEFAULT_DAILY_UPDATE_TIME,
		timezone = '',
		autoDetectTimezone = false
	}: {
		time?: string;
		timezone?: string;
		autoDetectTimezone?: boolean;
	} = $props();

	// Daily updates go out on 15-minute slots; show older off-slot times rounded down.
	let selectedTime = $state(untrack(() => roundDailyUpdateTime(time) ?? toTimeInputValue(time)));
	let selectedTimezone = $state(untrack(() => timezone || DEFAULT_DAILY_UPDATE_TIMEZONE));
	const timeZoneGroups = groupTimeZones();
	let groups = $derived.by(() => {
		if (selectedTimezone && isValidIanaTimeZone(selectedTimezone)) {
			const exists = timeZoneGroups.some((group) =>
				group.zones.some((zone) => zone.id === selectedTimezone),
			);
			if (!exists) {
				return [
					{ region: 'Current', zones: [{ id: selectedTimezone, label: selectedTimezone }] },
					...timeZoneGroups
				];
			}
		}
		return timeZoneGroups;
	});

	onMount(() => {
		if (autoDetectTimezone && !timezone) {
			selectedTimezone = resolveBrowserTimeZone();
		}
	});
</script>

<div class="schedule">
	<div class="field">
		<label class="field-label" for="dailyUpdateTime">Send time</label>
		<input
			class="input"
			id="dailyUpdateTime"
			name="dailyUpdateTime"
			type="time"
			required
			step={DAILY_UPDATE_TIME_STEP_SECONDS}
			bind:value={selectedTime}
		/>
	</div>
	<div class="field">
		<label class="field-label" for="dailyUpdateTimezone">Timezone</label>
		<select
			class="select"
			id="dailyUpdateTimezone"
			name="dailyUpdateTimezone"
			required
			bind:value={selectedTimezone}
		>
			{#each groups as group (group.region)}
				<optgroup label={group.region}>
					{#each group.zones as zone (zone.id)}
						<option value={zone.id}>{zone.label}</option>
					{/each}
				</optgroup>
			{/each}
		</select>
	</div>
</div>

<style>
	.schedule {
		display: grid;
		grid-template-columns: minmax(8.5rem, 11rem) minmax(0, 1fr);
		gap: var(--space-4);
	}

	.select {
		cursor: pointer;
	}

	@media (max-width: 540px) {
		.schedule {
			grid-template-columns: 1fr;
		}
	}
</style>

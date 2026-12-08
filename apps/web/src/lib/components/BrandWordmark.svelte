<script lang="ts">
	interface Props {
		class?: string;
		/** Where the logo goes: the marketing home outside the app, the reports list inside it. */
		href?: string;
	}

	let { class: className = '', href = '/' }: Props = $props();
</script>

<a {href} class="wordmark {className}" aria-label={href === '/' ? undefined : 'Redports: your reports'}>
	<svg class="wordmark-icon" viewBox="0 0 32 32" fill="none" aria-hidden="true">
		<rect width="32" height="32" rx="7" fill="currentColor" class="wordmark-icon-bg" />
		<g transform="translate(0 32) scale(0.003125 -0.003125)">
			<path
				fill="currentColor"
				class="wordmark-icon-mark"
				d="M5833 7936 c-104 -34 -208 -126 -261 -232 -38 -75 -27 -40 -372 -1234 -332 -1147 -333 -1151 -426 -1195 -76 -36 -306 -6 -1514 200 -539 92 -678 97 -821 25 -114 -58 -170 -135 -229 -315 -18 -55 -74 -208 -125 -340 -175 -454 -265 -729 -581 -1770 -138 -457 -148 -508 -119 -596 38 -113 97 -152 500 -331 419 -187 542 -223 781 -235 152 -7 195 9 249 91 18 28 166 384 329 791 163 407 308 764 322 793 55 110 91 120 364 97 599 -48 804 -72 1187 -140 190 -33 417 -56 582 -58 128 -2 139 -1 193 25 105 49 131 109 233 534 158 661 244 993 401 1544 85 297 106 343 167 371 90 40 301 18 622 -66 569 -149 1009 -245 1126 -245 148 0 178 38 283 364 192 596 258 870 260 1082 1 128 1 131 -29 180 -62 100 -255 185 -637 278 -183 45 -1749 339 -1953 367 -194 26 -473 35 -532 15z"
			/>
		</g>
	</svg>
	<span class="wordmark-text">
		<span class="wordmark-mark">Red</span><span class="wordmark-rest">ports</span>
	</span>
</a>

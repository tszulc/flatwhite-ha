import { bindFirstPhoto, photo, speakerKind } from './photos';
import { button, connected, el, icon, moreInfo, setChildren, setText, syncRange, throttle, validState, type Hass } from './types';

type Speaker = { entity: string; name: string; room: string };

export class SpeakerControls {
  readonly card = el('article', 'media-card');
  private buttons = new Map<string, HTMLButtonElement>();
  private art = el('img');
  private fallback = el('span', 'album-fallback');
  private title = el('div', 'track-title');
  private artist = el('div', 'track-artist');
  private previous = button('Previous track', 'mdi:skip-previous', () => this.send('media_previous_track'));
  private play = button('Play / pause', 'mdi:play', () => this.send('media_play_pause'), 'play-button');
  private next = button('Next track', 'mdi:skip-next', () => this.send('media_next_track'));
  private slider = el('input');
  private volume = el('span', 'volume-value');
  private adjusting = false;
  selected: string;

  constructor(private hass: Hass, private speakers: Speaker[], selected: string | undefined,
    folder: string | undefined, hidden: string[], customising: boolean,
    private pending: Set<string>, private run: (id: string, action: () => Promise<unknown>) => Promise<void>) {
    this.selected = speakers.find(s => s.entity === selected)?.entity ?? speakers[0].entity;
    const head = el('div', 'media-head');
    head.append(el('h2', '', 'Listening'));
    const picker = el('div', 'speakers');
    picker.setAttribute('role', 'radiogroup');
    picker.setAttribute('aria-label', 'Speaker');
    picker.hidden = speakers.length < (customising ? 1 : 2);
    let drag: number | undefined;
    for (const speaker of speakers) {
      const {entity, name} = speaker;
      const choice = el('button', 'speaker');
      choice.type = 'button';
      choice.dataset.entity = entity;
      choice.dataset.name = name;
      choice.classList.toggle('left-out', hidden.includes(entity));
      choice.setAttribute('role', 'radio');
      const pic = el('img', 'speaker-photo');
      pic.alt = '';
      const kind = speakerKind(speaker, hass);
      const glyph = el('span', 'speaker-glyph');
      glyph.append(icon(kind.glyph));
      bindFirstPhoto(pic, kind.files.map(file => photo(file, folder)), glyph);
      choice.append(pic, glyph, el('span', 'speaker-name', name.replace(/^Living room /, '')));
      choice.addEventListener('click', () => {
        if (drag !== undefined || this.selected === entity) return;
        this.selected = entity;
        cancel();
        this.update(this.hass);
      });
      this.buttons.set(entity, choice);
      picker.append(choice);
    }
    const display = el('div', 'media-display');
    const album = el('div', 'album');
    this.art.alt = 'Current album artwork';
    this.art.hidden = true;
    this.fallback.append(icon('mdi:music'));
    album.append(this.art, this.fallback);
    const track = el('div', 'track');
    track.append(this.title, this.artist);
    display.append(album, track);
    const transport = el('div', 'transport');
    transport.append(this.previous, this.play, this.next);
    const volume = el('div', 'volume');
    const slider = this.slider;
    slider.type = 'range';
    slider.min = '0';
    slider.max = '100';
    slider.step = '1';
    slider.setAttribute('aria-label', 'Speaker volume');
    let target = this.selected;
    const setVolume = throttle(value => {
      if (target === this.selected && this.card.isConnected)
        void this.hass.callService('media_player', 'volume_set', { entity_id: target, volume_level: value / 100 }).catch(() => {});
    });
    slider.addEventListener('input', () => {
      this.adjusting = true;
      target = this.selected;
      this.volume.textContent = slider.value + '%';
      setVolume(Number(slider.value));
    });
    slider.addEventListener('change', () => {
      this.adjusting = false;
      target = this.selected;
      setVolume(Number(slider.value), true);
    });
    const cancel = () => { this.adjusting = false; target = ''; };
    slider.addEventListener('blur', cancel);
    // A second finger must not redirect an in-progress drag to a different room.
    slider.addEventListener('pointerdown', event => {
      if (drag !== undefined || event.button !== 0) return;
      drag = event.pointerId;
      const controller = new AbortController();
      const finish = (end?: PointerEvent) => {
        if (end && end.pointerId !== drag) return;
        if (end?.type !== 'pointerup') cancel();
        drag = undefined;
        controller.abort();
      };
      const options = {capture: true, signal: controller.signal};
      window.addEventListener('pointerup', finish, options);
      window.addEventListener('pointercancel', finish, options);
      window.addEventListener('blur', () => finish(), {signal: controller.signal});
    });
    volume.append(icon('mdi:volume-low'), slider, this.volume);
    const info = el('button', 'open-player', 'Open player');
    info.addEventListener('click', () => moreInfo(this.card, this.selected));
    this.card.append(head, picker, display, transport, volume, info);
  }

  private send(service: string) {
    const id = this.selected;
    if (validState(this.hass.states[id]?.state))
      void this.run(id, () => this.hass.callService('media_player', service, { entity_id: id }));
  }

  update(hass: Hass) {
    this.hass = hass;
    const e = hass.states[this.selected];
    const available = connected(hass) && validState(e?.state);
    const playing = e?.state === 'playing';
    const hasContent = !!e?.attributes.media_title;
    setText(this.title, e?.attributes.media_title || (!available ? 'Unavailable' : e.state === 'off' ? 'Player is off' : 'Nothing playing'));
    setText(this.artist, e?.attributes.media_artist || e?.attributes.media_album_name || this.speakers.find(s => s.entity === this.selected)?.name || '');
    for (const [id, choice] of this.buttons) {
      const selected = id === this.selected;
      choice.classList.toggle('selected', selected);
      choice.setAttribute('aria-checked', String(selected));
      choice.classList.toggle('playing', hass.states[id]?.state === 'playing');
    }
    const pic = e?.attributes.entity_picture;
    this.art.hidden = !pic;
    if (pic && this.art.getAttribute('src') !== pic) this.art.src = pic;
    this.fallback.hidden = !!pic;
    const features = Number(e?.attributes.supported_features || 0);
    for (const [control, feature] of [[this.previous, 16], [this.next, 32], [this.play, playing ? 1 : 16384]] as const) {
      control.disabled = !available || this.pending.has(this.selected) || !(features & feature) || (!playing && !hasContent && e?.state !== 'paused');
    }
    setChildren(this.play, playing ? 'pause' : 'play', () => [icon(playing ? 'mdi:pause' : 'mdi:play')]);
    this.play.setAttribute('aria-label', playing ? 'Pause playback' : 'Resume playback');
    this.slider.disabled = !available || !(features & 4);
    if (this.slider.disabled) this.adjusting = false;
    if (!this.adjusting) {
      const value = Math.round(Number(e?.attributes.volume_level || 0) * 100);
      this.slider.value = String(value);
      syncRange(this.slider);
      setText(this.volume, available ? value + '%' : '—');
    }
  }
}

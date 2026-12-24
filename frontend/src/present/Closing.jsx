import { useEffect, useRef, useState } from 'react';
import { drawField } from './field.js';

function Field({ rain, play }) {
  const canvas = useRef(null);
  const paint = useRef(null);
  // Mount early and draw the first frame (it builds the paper texture, ~50 ms) while the quote is
  // still on screen, so switching to the field does not stall.
  useEffect(() => {
    paint.current = drawField(canvas.current, rain);
    const warm = setTimeout(() => paint.current(0), 400);
    return () => clearTimeout(warm);
  }, [rain]);
  useEffect(() => {
    if (!play) return undefined;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      paint.current(4);
      return undefined;
    }
    // Paint at 24 fps and keep going: the farmer keeps working and the rain keeps falling
    // instead of freezing on the last frame while the presenter is still talking.
    let frame = 0;
    paint.current(0);
    const timer = setInterval(() => paint.current(++frame / 24), 1000 / 24);
    return () => clearInterval(timer);
  }, [play, rain]);
  return (
    <canvas
      ref={canvas}
      className={play ? 'on' : undefined}
      width="1600"
      height="900"
      aria-hidden={!play}
      aria-label={rain ? '農夫走進田裡，疏通水溝' : '農夫走進田裡，為作物澆水'}
    />
  );
}

export default function Closing({ count, voters = 0, winner, title }) {
  // With no taps there is nothing to count, so open on the quote instead of "0 次".
  const [scene, setScene] = useState(count > 0 ? 'count' : 'quote');
  useEffect(() => {
    const quote = setTimeout(() => setScene('quote'), count > 0 ? 2400 : 0);
    const field = setTimeout(() => setScene('field'), count > 0 ? 5500 : 3100);
    return () => {
      clearTimeout(quote);
      clearTimeout(field);
    };
  }, []);
  return (
    <section className={'pr-full pr-closing ' + scene} aria-live="polite">
      {scene === 'count' && (
        <div className="pr-total">
          <p>大家一共點了</p>
          <strong>{count.toLocaleString('zh-TW')}</strong> 次
          {voters > 0 && <p className="pr-total-voters">共 {voters.toLocaleString('zh-TW')} 人參與</p>}
        </div>
      )}
      {scene === 'quote' && <h1>{title}</h1>}
      <Field rain={winner === 'rain'} play={scene === 'field'} />
    </section>
  );
}

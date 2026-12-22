import { useEffect, useRef, useState } from 'react';
import { drawField } from './field.js';

function Field({ rain }) {
  const canvas = useRef(null);
  useEffect(() => {
    const paint = drawField(canvas.current, rain);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      paint(4);
      return;
    }
    // Keep the same stop-motion cadence as the opening, then hold the last frame.
    let frame = 0;
    paint(0);
    const timer = setInterval(() => {
      paint(++frame / 12);
      if (frame === 60) clearInterval(timer);
    }, 1000 / 12);
    return () => clearInterval(timer);
  }, [rain]);
  return (
    <canvas
      ref={canvas}
      width="1600"
      height="900"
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
      {scene === 'field' && <Field rain={winner === 'rain'} />}
    </section>
  );
}

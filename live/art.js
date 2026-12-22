// Hand-cut mascots, drawn in their own local coordinate systems.
const Art=(()=>{
 const svg=(box,body)=>'<svg viewBox="'+box+'" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">'+body+'</svg>';
 const repeat=(n,draw)=>Array.from({length:n},(_,i)=>draw(i)).join('');
 const leaf=svg('0 0 48 48','<path fill="#4E8A3A" d="M22 43V25Q4 26 3 9q20 0 21 14Q25 4 46 4 45 25 27 26v17z"/><path fill="#2E7D4F" d="M4 43q1-16 16-14v14zm25 0V29q14-2 16 14z"/>');
 const eyes='<g fill="#2B2622"><ellipse cx="148" cy="162" rx="11" ry="18"/><ellipse cx="219" cy="162" rx="11" ry="18"/><path d="M119 122l47 15-3 9-48-11zm127-2-44 17 3 9 46-13z"/><path d="M155 201q27-38 57-1l-7 7q-21-21-43 1z"/></g><g fill="#fff8db"><circle cx="151" cy="155" r="4"/><circle cx="222" cy="155" r="4"/></g>';
 const rain=svg('0 0 360 320',`<g class="drops" stroke-linecap="round">${repeat(6,i=>'<path stroke="'+(i%2?'#2F7FD8':'#8ae0ff')+'" stroke-width="12" d="M'+(58+i*48)+' '+(242+i%3*8)+'l-13 '+(i%2?44:28)+'"/>')}</g>
 <g class="bob"><path fill="#2F7FD8" d="M80 234Q22 230 18 177 8 112 84 95 87 27 155 23 203 18 230 70 295 54 299 121 351 135 343 184 337 229 287 233Z"/>
 <path fill="#65befa" d="M74 217C-11 204 8 92 89 94 94 9 199-6 232 69 276 53 309 86 298 122 357 120 361 212 301 215Z"/>
 <path fill="#b0e5fc" d="M32 155Q22 99 89 94 91 44 135 28 193 9 223 53 139 11 107 111 54 109 32 155Z"/>
 <g fill="#418cde"><ellipse cx="106" cy="185" rx="20" ry="10"/><ellipse cx="262" cy="184" rx="21" ry="11"/></g>
 <g transform="rotate(6 180 150)">${eyes}</g><path fill="#F4C430" d="M175 213l-28 53 34-3-9 51 57-77-36 5 19-33Z"/></g>
 <path fill="#b3e3ff" d="M281 22l-9 24-15-20zm39 30-31 7 16-24z"/>`);
 const drought=svg('0 0 360 320',`<g class="spin" fill="#E8742A">${repeat(14,i=>'<path transform="rotate('+i*360/14+' 180 160)" d="M154 55l24-'+(i%2?37:49)+' 26 '+(i%2?37:49)+'-17 19z"/>')}</g>
 <g class="bob"><circle fill="#E8742A" cx="180" cy="164" r="111"/><circle fill="#F4C430" cx="180" cy="155" r="108"/>
 <path fill="#ffe590" d="M77 169C66 64 179 15 245 70 170 41 101 82 77 169"/>
 <g fill="#fc7c44"><ellipse cx="114" cy="184" rx="19" ry="10"/><ellipse cx="249" cy="184" rx="19" ry="10"/></g>
 <g transform="rotate(-6 180 150)">${eyes}</g>
 <path fill="#fff6ca" d="M221 85q8-22 0-31 32 28 13 39-9 4-13-8"/></g>
 <g stroke="#ffc374" stroke-width="7" fill="none"><path d="M31 97q-16-15-3-32t-1-32m299 209q-16-16-4-32t-1-32"/></g>`);
 const landscape=svg('0 0 1600 300',`<path fill="#d1be96" d="M0 73l155-49 238 122 226-41 254 69 211-67 85 17 252-106 179 78v204H0Z"/>
 <path fill="#a7b477" d="M0 114l249-22 332 90 440 14 313-93 266 36v161H0Z"/>
 <g fill="#467849">${repeat(27,i=>'<ellipse cx="'+(i*66)+'" cy="'+(141+42*Math.sin(i/4))+'" rx="'+(22+i%4*7)+'" ry="'+(33+i%3*12)+'"/>')}</g>
 <g transform="translate(1245 96)"><path fill="#d88c54" d="M0 42V0l39-32L88 1v48z"/><path fill="#b35738" d="M-12 6l49-47 34 6 35 43-29-1-37-32L7 6Z"/><path fill="#ffdb7a" d="M17 14h14v18H17zm28 0h12v18H45Z"/></g>
 <path fill="#85a94c" d="M0 116q360 24 783 65 435-81 817-23v142H0Z"/>
 <path fill="#294c3d" d="M0 141q794-2 1600 145v25H0Z"/>
 <g fill="#628141">${repeat(9,i=>'<path d="M'+(600+i*55)+' 173l'+(i*229-914)+' 130h-143z"/>')}</g>
 <path fill="#2E7D4F" d="M0 209q681 145 1600-11v120H0Z"/>
 <g fill="#4E8A3A">${repeat(23,i=>'<path transform="translate('+i*76+' '+(239+42*Math.sin(i/7))+') scale('+(1+.25*Math.cos(i))+')" d="M0 8Q-35 8-38-24-3-23 0 8Q-2-24 31-36 32-5 0 8Z"/>')}</g>`);
 return {rain,drought,landscape,leaf}
})();
document.querySelectorAll('[data-art]').forEach(el=>el.innerHTML=Art[el.dataset.art]);

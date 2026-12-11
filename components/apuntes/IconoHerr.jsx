export default function IconoHerr({ id }) {
  const d = {
    boli: "M4 20l4-1 11-11-3-3L5 16l-1 4zM14 6l3 3",
    subrayador: "M9 15l-3 3h5l1-1M9 15l7-7 3 3-7 7M9 15l3 3M4 21h16",
    borrador: "M8 20h12M5 14l8-8 6 6-8 8H9l-4-4v-2z",
    texto: "M5 6V4h14v2M12 4v16M9 20h6",
    mano: "M8 12V6a1.5 1.5 0 0 1 3 0v5M11 11V4.5a1.5 1.5 0 0 1 3 0V11M14 11V6a1.5 1.5 0 0 1 3 0v7c0 4-2.5 7-6 7-2.5 0-4-1.5-5.5-4L4 12.5a1.5 1.5 0 0 1 2.5-1.5L8 13",
    deshacer: "M9 14L4 9l5-5M4 9h11a5 5 0 0 1 0 10h-4",
    rehacer: "M15 14l5-5-5-5M20 9H9a5 5 0 0 0 0 10h4",
    expandir: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5",
    contraer: "M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5",
  }[id];
  return (
    <svg className="icono" viewBox="0 0 24 24" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

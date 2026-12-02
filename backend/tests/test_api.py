import unittest
from unittest.mock import patch

from fastapi import HTTPException

with patch("dotenv.load_dotenv"):
    import main


class AskApiTests(unittest.TestCase):
    def test_ask_rejects_whitespace_only_question(self):
        request = main.AskRequest(question="   ")
        with self.assertRaises(HTTPException) as raised:
            main.ask(request)

        self.assertEqual(raised.exception.status_code, 422)
        self.assertEqual(raised.exception.detail, "Question must not be blank.")

    def test_ask_returns_llm_answer_and_sources(self):
        graph = {"nodes": [], "network_links": [], "dependencies": []}
        answer = {
            "answer": "The graph has no components.",
            "sources": ["twin.db > graph data"],
            "provider": "groq",
        }
        scenario = {"impact_score": 50}

        with patch.object(main.db, "load_graph", return_value=graph), patch.object(
            main, "generate_answer", return_value=answer
        ) as generate, patch.object(main, "simulate", return_value=scenario) as simulate:
            response = main.ask(
                main.AskRequest(
                    question="Summarize the graph.",
                    attacked=["office_pc"],
                    isolated=["core_switch"],
                    horizon=90,
                    crews=4,
                    attack_times={"office_pc": 7},
                    manual_bypasses=["north_valve"],
                    history=[{"role": "user", "content": "Hi"}],
                    anonymize_labels=True,
                    provider="groq",
                )
            )

        self.assertEqual(response["source"], "llm")
        self.assertEqual(response["sources"], answer["sources"])
        self.assertEqual(response["provider"], "groq")
        self.assertEqual(generate.call_args.kwargs["history"][0]["role"], "user")
        self.assertTrue(generate.call_args.kwargs["anonymize_labels"])
        self.assertEqual(generate.call_args.kwargs["provider"], "groq")
        self.assertEqual(generate.call_args.kwargs["simulation_result"], scenario)
        simulate.assert_called_once_with(
            graph,
            ["office_pc"],
            ["core_switch"],
            90,
            4,
            {"office_pc": 7},
            ["north_valve"],
        )

    def test_ask_surfaces_local_model_unavailable(self):
        graph = {"nodes": [], "network_links": [], "dependencies": []}

        with patch.object(main.db, "load_graph", return_value=graph), patch.object(
            main,
            "generate_answer",
            side_effect=main.OllamaUnavailableError("Start local Ollama."),
        ):
            request = main.AskRequest(question="Summarize the graph.", provider="local")
            with self.assertRaises(HTTPException) as raised:
                main.ask(request)

        self.assertEqual(raised.exception.status_code, 503)
        self.assertEqual(raised.exception.detail, "Start local Ollama.")


if __name__ == "__main__":
    unittest.main()

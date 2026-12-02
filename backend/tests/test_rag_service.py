import json
import tempfile
import unittest
from io import BytesIO
from pathlib import Path
from urllib.error import HTTPError
from unittest.mock import patch

from rag_service import (
    GroqConfigurationError,
    GroqRequestError,
    OllamaConfigurationError,
    ask_groq_model,
    ask_local_model,
    generate_answer,
    refresh_knowledge_index,
    retrieve_documents,
    retrieve_graph_context,
)


class RagServiceTests(unittest.TestCase):
    def test_markdown_is_indexed_and_searchable_with_source_section(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            document = root / "recovery.md"
            document.write_text(
                "# Water tank\n\nThe Soroka water tank provides two hours of reserve.",
                encoding="utf-8",
            )
            index_path = root / "knowledge.db"

            refresh_knowledge_index(index_path, [document], root)
            results = retrieve_documents("Soroka tank reserve", index_path)

            self.assertEqual(len(results), 1)
            self.assertEqual(results[0]["source"], "recovery.md")
            self.assertEqual(results[0]["section"], "Water tank")
            self.assertIn("two hours", results[0]["content"])

    def test_graph_retrieval_includes_matching_node_and_related_dependency(self):
        graph = {
            "nodes": [
                {"id": "scada_server", "label": "SCADA Server", "type": "ot"},
                {"id": "ot_switch", "label": "OT Switch", "type": "network"},
                {"id": "water_quality", "label": "Water Quality", "type": "service"},
            ],
            "network_links": [
                {"a": "scada_server", "b": "ot_switch", "minutes": 2},
            ],
            "dependencies": [
                {"node": "water_quality", "depends_on": "scada_server", "minutes": 5},
            ],
        }

        context = retrieve_graph_context("What depends on the SCADA Server?", graph)

        names = {node["name"] for node in context["relevant_components"]}
        self.assertIn("SCADA Server", names)
        self.assertIn("Water Quality", names)
        self.assertEqual(context["dependencies"][0]["depends_on"], "SCADA Server")

    def test_local_model_call_parses_ollama_response(self):
        response = BytesIO(
            json.dumps({"message": {"content": "The scenario affects two services."}}).encode()
        )
        with patch("rag_service.urlopen", return_value=response):
            answer = ask_local_model(
                [{"role": "user", "content": "Summarize."}],
                model="qwen2.5:1.5b",
                base_url="http://127.0.0.1:11434",
            )

        self.assertEqual(answer, "The scenario affects two services.")

    def test_answer_uses_retrieved_markdown_and_anonymizes_graph_labels(self):
        graph = {
            "nodes": [
                {"id": "scada_server", "label": "SCADA Server", "type": "ot"},
            ],
            "network_links": [],
            "dependencies": [],
        }
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            document = root / "scada.md"
            document.write_text(
                "# SCADA Server guide\n\nReviewed demo reference for the SCADA Server.",
                encoding="utf-8",
            )
            index_path = root / "knowledge.db"
            refresh_knowledge_index(index_path, [document], root)

            with patch(
                "rag_service.ask_local_model", return_value="Use the retrieved reference."
            ) as model_call:
                result = generate_answer(
                    "Tell me about SCADA Server.",
                    graph,
                    anonymize_labels=True,
                    knowledge_db_path=index_path,
                )

        model_messages = json.dumps(model_call.call_args.args[0])
        self.assertIn("Component 1", model_messages)
        self.assertNotIn("SCADA Server", model_messages)
        self.assertEqual(result["answer"], "Use the retrieved reference.")
        self.assertEqual(result["sources"][0], "scada.md > SCADA Server guide")

    def test_remote_ollama_endpoint_is_rejected(self):
        with self.assertRaises(OllamaConfigurationError):
            ask_local_model(
                [{"role": "user", "content": "Do not send this remotely."}],
                base_url="https://example.com",
            )

    def test_groq_client_uses_cloud_credentials_and_parses_openai_response(self):
        response = BytesIO(
            json.dumps(
                {"choices": [{"message": {"content": "Cloud answer."}}]}
            ).encode()
        )
        with patch.dict("os.environ", {"LLM_IS_LOCAL": "false"}), patch(
            "rag_service.urlopen", return_value=response
        ) as urlopen_mock:
            answer = ask_groq_model(
                [{"role": "user", "content": "Summarize."}],
                model="verified-model",
                base_url="https://api.groq.com/openai/v1/chat/completions",
                api_key="test-key",
            )

        request = urlopen_mock.call_args.args[0]
        payload = json.loads(request.data)
        self.assertEqual(answer, "Cloud answer.")
        self.assertEqual(request.get_header("Authorization"), "Bearer test-key")
        self.assertEqual(payload["model"], "verified-model")
        self.assertEqual(payload["max_completion_tokens"], 2048)
        self.assertEqual(payload["reasoning_effort"], "medium")
        self.assertFalse(payload["stream"])
        self.assertNotIn("max_tokens", payload)

    def test_groq_model_must_be_configured_before_call(self):
        with patch.dict(
            "os.environ",
            {"GROQ_API_KEY": "test-key", "LLM_MODEL": "", "LLM_IS_LOCAL": "false"},
            clear=True,
        ):
            with self.assertRaises(GroqConfigurationError):
                ask_groq_model(
                    [{"role": "user", "content": "Summarize."}],
                )

    def test_groq_unauthorized_error_identifies_invalid_key(self):
        error = HTTPError("https://api.groq.com", 401, "Unauthorized", {}, BytesIO())
        with patch.dict("os.environ", {"LLM_IS_LOCAL": "false"}), patch(
            "rag_service.urlopen", side_effect=error
        ):
            with self.assertRaisesRegex(GroqConfigurationError, "HTTP 401"):
                ask_groq_model(
                    [{"role": "user", "content": "Summarize."}],
                    model="verified-model",
                    api_key="test-key",
                )

    def test_groq_forbidden_error_identifies_model_access(self):
        error = HTTPError("https://api.groq.com", 403, "Forbidden", {}, BytesIO())
        with patch.dict("os.environ", {"LLM_IS_LOCAL": "false"}), patch(
            "rag_service.urlopen", side_effect=error
        ):
            with self.assertRaisesRegex(GroqConfigurationError, "HTTP 403"):
                ask_groq_model(
                    [{"role": "user", "content": "Summarize."}],
                    model="verified-model",
                    api_key="test-key",
                )

    def test_groq_request_error_includes_provider_detail(self):
        error_body = json.dumps(
            {"error": {"message": "Unsupported parameter: max_tokens"}}
        ).encode()
        error = HTTPError(
            "https://api.groq.com", 400, "Bad Request", {}, BytesIO(error_body)
        )
        with patch.dict("os.environ", {"LLM_IS_LOCAL": "false"}), patch(
            "rag_service.urlopen", side_effect=error
        ):
            with self.assertRaisesRegex(GroqRequestError, "Unsupported parameter"):
                ask_groq_model(
                    [{"role": "user", "content": "Summarize."}],
                    model="verified-model",
                    api_key="test-key",
                )

    def test_off_topic_request_is_refused_without_calling_provider(self):
        graph = {"nodes": [], "network_links": [], "dependencies": []}

        with patch("rag_service.ask_groq_model") as groq_mock:
            result = generate_answer(
                "Give me a recipe for cake.",
                graph,
                provider="groq",
                knowledge_db_path=Path("missing-knowledge.db"),
            )

        self.assertIn("not unrelated topics", result["answer"])
        groq_mock.assert_not_called()


if __name__ == "__main__":
    unittest.main()
